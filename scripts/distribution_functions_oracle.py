#!/usr/bin/env python3
"""Independent expected values for the distribution functions of Calculate.

Every formula below is written from the definitions on pages 285 to 288 of the
printed guide v2.20 and evaluated with mpmath at 60 digits, or with exact
fractions where all inputs are decimals. Nothing is read from PCT.

    python3 scripts/distribution_functions_oracle.py > scripts/fixtures/distribution-functions.json
"""
import json
import math
import random
import sys
from fractions import Fraction as Q

import mpmath as mp

mp.mp.dps = 60
SEED = 20261227


def m(text):
    return mp.mpf(text)


# ---- Areas. Each returns P(lower <= X <= upper), always from the short side. ----
def normal_area(lo, hi, mean, sigma):
    a, b = (m(lo) - m(mean)) / m(sigma), (m(hi) - m(mean)) / m(sigma)
    if a > 0:
        a, b = -b, -a
    return (mp.erfc(-b / mp.sqrt(2)) - mp.erfc(-a / mp.sqrt(2))) / 2


def t_below(x, df):
    x, df = m(x), m(df)
    tail = mp.betainc(df / 2, mp.mpf(1) / 2, 0, df / (df + x * x), regularized=True) / 2
    return tail if x < 0 else 1 - tail


def t_above(x, df):
    return t_below(-m(x), df)


def chi_below(x, df):
    x = max(m(x), mp.mpf(0))
    return mp.gammainc(m(df) / 2, 0, x / 2, regularized=True)


def chi_above(x, df):
    x = max(m(x), mp.mpf(0))
    return mp.gammainc(m(df) / 2, x / 2, mp.inf, regularized=True)


def f_below(x, n, d):
    x, n, d = max(m(x), mp.mpf(0)), m(n), m(d)
    return mp.betainc(n / 2, d / 2, 0, n * x / (n * x + d), regularized=True)


def f_above(x, n, d):
    x, n, d = max(m(x), mp.mpf(0)), m(n), m(d)
    return mp.betainc(d / 2, n / 2, 0, d / (n * x + d), regularized=True)


def area(below, above, lo, hi, *rest):
    # 60 working digits plus the short side leave far more than 20 good ones.
    with mp.workdps(120):
        a, b = above(lo, *rest), above(hi, *rest)
        c, d = below(lo, *rest), below(hi, *rest)
        return +(d - c if c < a else a - b)


# ---- Densities. ----
def normal_density(x, mean, sigma):
    z = (m(x) - m(mean)) / m(sigma)
    return mp.exp(-z * z / 2) / (m(sigma) * mp.sqrt(2 * mp.pi))


def t_density(x, df):
    x, df = m(x), m(df)
    return mp.exp(mp.loggamma((df + 1) / 2) - mp.loggamma(df / 2)) / mp.sqrt(df * mp.pi) * (1 + x * x / df) ** (-(df + 1) / 2)


def chi_density(x, df):
    x, k = m(x), m(df) / 2
    if x < 0:
        return mp.mpf(0)
    return x ** (k - 1) * mp.exp(-x / 2 - k * mp.log(2) - mp.loggamma(k))


def f_density(x, n, d):
    x, n, d = m(x), m(n), m(d)
    if x < 0:
        return mp.mpf(0)
    logs = mp.loggamma((n + d) / 2) - mp.loggamma(n / 2) - mp.loggamma(d / 2)
    return mp.exp(logs) * (n / d) ** (n / 2) * x ** (n / 2 - 1) * (1 + n * x / d) ** (-(n + d) / 2)


# ---- Whole-number outcomes, as exact fractions or 60-digit terms. ----
def binomial_mass(k, n, p):
    n, p = int(n), Q(p)
    return Q(choose(n, k)) * p ** k * (1 - p) ** (n - k) if 0 <= k <= n else Q(0)


def choose(n, k):
    if k < 0 or k > n:
        return 0
    out = 1
    for i in range(min(k, n - k)):
        out = out * (n - i) // (i + 1)
    return out


def geometric_mass(k, p):
    return Q(p) * (1 - Q(p)) ** (k - 1) if k >= 1 else Q(0)


def hyper_mass(k, n, M, N):
    n, M, N = int(n), int(M), int(N)
    return Q(choose(M, k) * choose(N - M, n - k), choose(N, n))


def poisson_mass(k, lam):
    return mp.exp(k * mp.log(m(lam)) - m(lam) - mp.loggamma(k + 1)) if k >= 0 else mp.mpf(0)


def outcomes(lo, hi, top):
    a = Q(lo)
    a = max(0, -(-a.numerator // a.denominator))
    b = Q(hi)
    return range(a, min(b.numerator // b.denominator, top) + 1)


def total(mass, lo, hi, top, *rest):
    out = 0
    for k in outcomes(lo, hi, top):
        out += mass(k, *rest)
    return out


def point(mass, x, *rest):
    x = Q(x)
    return mass(x.numerator, *rest) if x.denominator == 1 else Q(0)


def smallest(mass, p, first, *rest):
    """The guide's discrete inverse: the smallest X with P(X' <= X) >= p."""
    p = Q(p)
    k, below = first, mass(first, *rest)
    while (Q(below) if isinstance(below, Q) else below) < (p if isinstance(below, Q) else m(p.numerator) / p.denominator):
        k += 1
        below += mass(k, *rest)
    return k


# ---- Inverses of the continuous distributions. ----
def solve(decreasing_or_increasing, target, lo, hi):
    f = lambda x: decreasing_or_increasing(x) - target
    lo, hi = mp.mpf(lo), mp.mpf(hi)
    sign = f(lo) > 0
    for _ in range(230):
        mid = (lo + hi) / 2
        if (f(mid) > 0) == sign:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def inv_normal(p, mean, sigma, tail):
    p = m(p)
    if tail == "C":
        z = mp.sqrt(2) * mp.erfinv(p)
        return m(mean) - m(sigma) * z, m(mean) + m(sigma) * z
    z = solve(lambda x: mp.erfc(-x / mp.sqrt(2)) / 2, p, -60, 60)
    return m(mean) + (z if tail == "L" else -z) * m(sigma)


def inv_t(p, df):  # The upper tail: P(X >= answer) = p, as InvTCD(0.25,1) = 1 shows.
    if Q(p) == Q(1, 2):
        return mp.mpf(0)  # The middle, by symmetry.
    return solve(lambda x: t_above(x, df), m(p), -2000, 2000)


def widen(f, p):
    hi = mp.mpf(1)
    while f(hi) > p:
        hi *= 4
    return hi


def inv_chi(p, df):
    return solve(lambda x: chi_above(x, df), m(p), 0, widen(lambda x: chi_above(x, df), m(p)))


def inv_f(p, n, d):
    return solve(lambda x: f_above(x, n, d), m(p), 0, widen(lambda x: f_above(x, n, d), m(p)))


SIDE = {'-1': "L", '0': "C", '1': "R", '"L"': "L", '"C"': "C", '"R"': "R", "”L”": "L"}


def value(name, a):
    """One answer, from the argument order of the guide's syntax lines."""
    if name == "NormPD":
        return normal_density(a[0], *(a[1:] or ["0", "1"]))
    if name == "NormCD":
        return normal_area(a[0], a[1], *(a[2:] or ["0", "1"]))
    if name == "InvNormCD":
        tail = "L"
        if len(a) in (2, 4):
            tail, a = SIDE[a[0]], a[1:]
        return inv_normal(a[0], *(a[1:] or ["0", "1"]), tail)
    if name == "tPD":
        return t_density(*a)
    if name == "tCD":
        return area(t_below, t_above, *a)
    if name == "InvTCD":
        return inv_t(*a)
    if name == "ChiPD":
        return chi_density(*a)
    if name == "ChiCD":
        return area(chi_below, chi_above, *a)
    if name == "InvChiCD":
        return inv_chi(*a)
    if name == "FPD":
        return f_density(*a)
    if name == "FCD":
        return area(f_below, f_above, *a)
    if name == "InvFCD":
        return inv_f(*a)
    kind = next(k for k in ("Binomial", "Poisson", "Hypergeo", "Geo") if k in name)
    mass, count, first = {"Binomial": (binomial_mass, 2, 0), "Poisson": (poisson_mass, 1, 0),
                          "Geo": (geometric_mass, 1, 1), "Hypergeo": (hyper_mass, 3, 0)}[kind]
    ahead, rest = a[:-count], a[-count:]
    if name.startswith("Inv"):
        return smallest(mass, ahead[0], first, *rest)
    if name.endswith("PD"):
        return point(mass, ahead[0], *rest)
    lo, hi = ahead if len(ahead) == 2 else ("0", ahead[0])  # "If Lower is omitted, Lower = 0 is assumed."
    top = {"Binomial": lambda: int(rest[0]), "Hypergeo": lambda: int(rest[0]), "Geo": lambda: 10 ** 4,
           "Poisson": lambda: int(m(rest[0]) + 60 * mp.sqrt(m(rest[0])) + 400)}[kind]()
    return total(mass, lo, hi, top, *rest)


def written(v):
    if isinstance(v, tuple):
        return [written(x) for x in v]
    if isinstance(v, int):
        return str(v)
    if isinstance(v, Q):
        v = mp.mpf(v.numerator) / v.denominator
    return mp.nstr(v, 25, min_fixed=1, max_fixed=0) if v else "0"


CASES = []


def one(name, *a, prints=None, note=None, within=None):
    case = {"call": f"{name}({','.join(a)})", "expected": written(value(name, list(a)))}
    if prints is not None:
        case["guide"] = prints
        got = m(case["expected"])
        assert mp.nstr(got, 10) == mp.nstr(m(prints), 10), (case, prints)
    if note:
        case["note"] = note
    if within:  # Relative. All others have to agree within 1e-12.
        case["within"] = within
    CASES.append(case)


def many(name, lists, *rest, prints=None):
    """Lists are written {a,b}, and answers pair up entry by entry."""
    size = len(lists[0])
    case = {"call": f"{name}({','.join('{' + ','.join(c) + '}' for c in lists)}{''.join(',' + r for r in rest)})",
            "expected": [written(value(name, [c[i] for c in lists] + list(rest))) for i in range(size)]}
    if prints:
        case["guide"] = prints
        for got, shown in zip(case["expected"], prints):
            assert mp.nstr(m(got), 10) == mp.nstr(m(shown), 10), (case, prints)
    CASES.append(case)


# ---- Every example that the guide prints, apart from ChiPD({0,1},1). ----
one("NormPD", "1", prints="0.2419707245")
many("NormPD", [["0.5", "1"]], prints=["0.3520653268", "0.2419707245"])
one("NormCD", "-1", "1", prints="0.6826894921")
many("NormCD", [["-1", "-2"], ["1", "2"]], prints=["0.6826894921", "0.9544997361"])
one("InvNormCD", "”L”", "0.7", "35", "2", prints="36.04880103")
many("InvNormCD", [["0.5", "0.7"]], "35", "2", prints=["35", "36.04880103"])
one("tPD", "1", "1", prints="0.1591549431")
many("tPD", [["0", "1"]], "1", prints=["0.3183098862", "0.1591549431"])
one("tCD", "0", "1", "1", prints="0.25")
many("tCD", [["0", "0"], ["1", "2"]], "1", prints=["0.25", "0.3524163823"])
one("InvTCD", "0.25", "1", prints="1")
many("InvTCD", [["0.25", "0.75"]], "1", prints=["1", "-1"])
one("ChiPD", "1", "1", prints="0.2419707245")
one("ChiCD", "0", "1", "1", prints="0.6826894921")
many("ChiCD", [["0", "0"], ["1", "2"]], "1", prints=["0.6826894921", "0.8427007929"])
one("InvChiCD", "0.319", "1", prints="0.9930420738")
many("InvChiCD", [["0.64", "0.319"]], "1", prints=["0.2187421667", "0.9930420738"])
one("FPD", "1", "1", "2", prints="0.1924500897")
many("FPD", [["1", "2"]], "1", "2", prints=["0.1924500897", "0.08838834765"])
one("FCD", "0", "1", "1", "2", prints="0.5773502692")
many("FCD", [["0", "0"], ["1", "2"]], "1", "2", prints=["0.5773502692", "0.7071067812"])
one("InvFCD", "0.43", "1", "2", prints="0.9625240705")
many("InvFCD", [["0.86", "0.43"]], "1", "2", prints=["0.03998368013", "0.9625240705"])
one("BinomialPD", "3", "5", "0.5", prints="0.3125")
many("BinomialPD", [["3", "5"]], "5", "0.5", prints=["0.3125", "0.03125"])
one("BinomialCD", "5", "10", "0.5", prints="0.623046875")
many("BinomialCD", [["0", "5"], ["5", "8"]], "10", "0.5", prints=["0.623046875", "0.6123046875"])
one("InvBinomialCD", "0.6", "10", "0.5", prints="5")
many("InvBinomialCD", [["0.6", "0.3"]], "10", "0.5", prints=["5", "4"])
one("PoissonPD", "1", "1.2", prints="0.3614330543")
many("PoissonPD", [["1", "2"]], "1.2", prints=["0.3614330543", "0.2168598326"])
one("PoissonCD", "1", "2", "1.2", prints="0.5782928869")
many("PoissonCD", [["1", "1"], ["2", "3"]], "1.2", prints=["0.5782928869", "0.6650368199"])
one("InvPoissonCD", "0.58", "1.2", prints="1")
many("InvPoissonCD", [["0.58", "0.75"]], "1.2", prints=["1", "2"])
one("GeoPD", "2", "0.8", prints="0.16")
many("GeoPD", [["2", "3"]], "0.8", prints=["0.16", "0.032"])
one("GeoCD", "1", "2", "0.8", prints="0.96")
many("GeoCD", [["1", "1"], ["2", "3"]], "0.8", prints=["0.96", "0.992"])
one("InvGeoCD", "0.96", "0.8", prints="2")
many("InvGeoCD", [["0.96", "0.992"]], "0.8", prints=["2", "3"])
one("HypergeoPD", "1", "5", "10", "20", prints="0.1354489164")
many("HypergeoPD", [["1", "2"]], "5", "10", "20", prints=["0.1354489164", "0.3482972136"])
one("HypergeoCD", "1", "2", "5", "10", "20", prints="0.48374613")
many("HypergeoCD", [["1", "1"], ["2", "3"]], "5", "10", "20", prints=["0.48374613", "0.8320433437"])
one("InvHypergeoCD", "0.48", "5", "10", "20", prints="2")
many("InvHypergeoCD", [["0.48", "0.83"]], "5", "10", "20", prints=["2", "3"])

# ---- Tails, defaults and hard places. ----
for tail in ("-1", "0", "1", '"L"', '"C"', '"R"'):
    one("InvNormCD", tail, "0.95")
    one("InvNormCD", tail, "0.7", "35", "2")
    one("InvNormCD", tail, "1ᴇ-10".replace("ᴇ", "E"))
one("InvNormCD", "0.05")
one("InvNormCD", "0.975", "100", "15")
one("NormPD", "130", "100", "15")
one("NormCD", "85", "130", "100", "15")
one("NormCD", "-1E99", "1.96", note="1E99 stands for infinity, page 58")
one("NormCD", "1.96", "1E99")
one("NormCD", "5", "10")
one("NormCD", "37", "38")
NARROW = "the engine keeps 16 digits of each bound, so their small difference has fewer"
one("NormCD", "3", "3.0000001", note=NARROW, within=1e-8)
one("NormCD", "2", "2")
one("NormCD", "10000000000000001", "10000000000000003", "10000000000000000", "2")
one("tCD", "-1E99", "-3.5", "7")
one("tCD", "2", "2.000001", "7", note=NARROW, within=1e-9)
one("tCD", "-2.5", "2.5", "4.6")
one("tPD", "-3", "0.5")
one("ChiPD", "0", "2")
one("ChiPD", "0", "3")
one("ChiPD", "-1", "3")
LARGE = "the density of a very large parameter keeps fewer digits"
one("ChiPD", "1000000", "1000000", note=LARGE, within=1e-9)
one("ChiPD", "998600", "999999", note=LARGE, within=1e-9)
one("PoissonPD", "87000", "87123.4", note=LARGE, within=1e-9)
one("FPD", "1.001", "2000000", "2000000", note=LARGE, within=1e-8)
one("ChiCD", "100", "1E99", "10")
one("ChiCD", "0", "0.001", "9")
one("ChiCD", "-5", "3", "2")
one("FCD", "4", "1E99", "3", "20")
one("FCD", "0", "3.2", "1", "14.7")
one("FPD", "0", "2", "5")
for name, rest in (("InvTCD", ["10"]), ("InvTCD", ["2.5"]), ("InvChiCD", ["10"]), ("InvChiCD", ["1"]), ("InvFCD", ["3", "20"])):
    for p in ("0.001", "0.025", "0.5", "0.95", "0.999"):
        one(name, p, *rest)
one("BinomialPD", "0", "0", "0.5")
one("BinomialPD", "2.5", "5", "0.5", note="no outcome between whole numbers")
one("BinomialPD", "3", "5", "0")
one("BinomialPD", "5", "5", "1")
one("BinomialCD", "-1", "3", "5", "0.3")
one("BinomialCD", "1.5", "2.5", "5", "0.3")
one("BinomialCD", "7", "7", "12", "0.35")
one("BinomialCD", "3", "99", "5", "0.3")
one("PoissonPD", "0", "0.01")
one("PoissonCD", "20", "2.5")
one("PoissonCD", "20", "30", "2.5")
one("GeoCD", "0", "0.8")
one("GeoCD", "4", "0.03")
one("GeoPD", "1", "1")
one("HypergeoCD", "3", "13", "4", "52")
one("HypergeoPD", "9", "5", "10", "20")
for p in ("0", "0.271", "0.729", "0.972", "0.999", "1"):
    one("InvBinomialCD", p, "3", "0.1", note="0.729, 0.972 and 0.999 are exact sums")
for p in ("0.8", "0.81", "0.96", "0.961"):
    one("InvGeoCD", p, "0.8")
for p in ("0.0001", "0.5", "0.9999"):
    one("InvPoissonCD", p, "12.5")
    one("InvHypergeoCD", p, "13", "4", "52")
    one("InvBinomialCD", p, "40", "0.35")

# ---- Seeded draws over ordinary inputs, every function and argument order. ----
draw = random.Random(SEED)


def dec(lo, hi, places):
    return str(Q(round(draw.uniform(lo, hi) * 10 ** places), 1)) if places == 0 else f"{draw.uniform(lo, hi):.{places}f}"


def ordered(a, b):
    return (a, b) if Q(a) <= Q(b) else (b, a)


def prob():
    return dec(0.01, 0.99, draw.choice((2, 3)))


ROUNDS = 12
for _ in range(ROUNDS):
    mean, sigma, df = dec(-50, 50, 1), dec(0.2, 20, 1), dec(0.5, 60, 1)
    n1, n2 = str(draw.randint(1, 30)), str(draw.randint(1, 40))
    one("NormPD", dec(-4, 4, 2))
    one("NormPD", dec(-80, 80, 1), mean, sigma)
    one("NormCD", *ordered(dec(-5, 5, 2), dec(-5, 5, 2)))
    one("NormCD", *ordered(dec(-80, 80, 1), dec(-80, 80, 1)), mean, sigma)
    one("InvNormCD", prob(), mean, sigma)
    one("InvNormCD", draw.choice(("-1", "0", "1")), prob(), mean, sigma)
    one("tPD", dec(-6, 6, 2), df)
    one("tCD", *ordered(dec(-6, 6, 2), dec(-6, 6, 2)), df)
    one("InvTCD", prob(), df)
    one("ChiPD", dec(0.1, 60, 2), df)
    one("ChiCD", *ordered(dec(0, 60, 2), dec(0, 60, 2)), df)
    one("InvChiCD", prob(), df)
    one("FPD", dec(0.1, 6, 2), n1, n2)
    one("FCD", *ordered(dec(0, 6, 2), dec(0, 6, 2)), n1, n2)
    one("InvFCD", prob(), n1, n2)
    n, P, lam = draw.randint(1, 60), prob(), dec(0.1, 40, 2)
    k = ordered(str(draw.randint(0, n)), str(draw.randint(0, n)))
    one("BinomialPD", k[0], str(n), P)
    one("BinomialCD", k[1], str(n), P)
    one("BinomialCD", *k, str(n), P)
    one("InvBinomialCD", prob(), str(n), P)
    k = ordered(str(draw.randint(0, 60)), str(draw.randint(0, 60)))
    one("PoissonPD", k[0], lam)
    one("PoissonCD", k[1], lam)
    one("PoissonCD", *k, lam)
    one("InvPoissonCD", prob(), lam)
    k = ordered(str(draw.randint(1, 12)), str(draw.randint(1, 12)))
    one("GeoPD", k[0], P)
    one("GeoCD", k[1], P)
    one("GeoCD", *k, P)
    one("InvGeoCD", prob(), P)
    N = draw.randint(20, 90)
    M, n = draw.randint(3, N - 3), draw.randint(2, 15)
    k = ordered(str(draw.randint(0, n)), str(draw.randint(0, n)))
    rest = [str(n), str(M), str(N)]
    one("HypergeoPD", k[0], *rest)
    one("HypergeoCD", k[1], *rest)
    one("HypergeoCD", *k, *rest)
    one("InvHypergeoCD", prob(), *rest)

def inverse_normal_reference():
    """Use the exact binary inputs accepted by the numerical engine.

    Ten adjacent values at each join distinguish a small displacement
    from the median from a rounded probability on either side. Very small
    center areas are inverted directly, without subtracting them from 1.
    """
    seed, digits = 4112, 82
    rng = random.Random(seed)
    probabilities = [0.125, 0.25, 0.5, 0.75, 1e-50, 1e-41, 1e-35, 1e-27, 1e-12, 1e-9]
    for corner in (0.25, 0.5, 0.75, 1.0):
        for direction in (0, 1):
            edge = corner
            for _ in range(10):
                edge = math.nextafter(edge, direction)
                if 0 < edge < 1:
                    probabilities.append(edge)
    probabilities.extend(rng.random() for _ in range(72))
    assert len(set(probabilities)) == 152
    with mp.workdps(digits):
        def inv(value):
            return float(mp.sqrt(2) * mp.erfinv(value))

        rows = []
        for prob in probabilities:
            x = mp.mpf(prob)
            rows.append([prob, inv(2 * x - 1), inv(x)])
        for area in (1e-300, 1e-200, 1e-70, 1e-24, 1e-19, 1e-18):
            rows.append([area, None, inv(mp.mpf(area))])
        # Choose a location opposite the rounded offset. The expected
        # coordinate retains the unrounded offset at these exact inputs.
        cancellation = []
        for center, probabilities in (
            (False, (0.75, 0.9, 0.975, 0.999, 1e-20)),
            (True, (0.8, 0.95, 0.999, 1e-16)),
        ):
            for prob in probabilities:
                x = mp.mpf(prob)
                z = mp.sqrt(2) * mp.erfinv(x if center else 2 * x - 1)
                for sigma in (1, 1e20, 1e100):
                    offset = mp.mpf(sigma) * z
                    mean = -float(offset)
                    cancellation.append([center, prob, sigma, mean, float(mp.mpf(mean) + offset)])
    return {"digits": digits, "seed": seed, "rows": rows, "cancellation": cancellation}


def inverse_student_reference():
    """Invert central mass by the regularized incomplete beta, at binary64 inputs.

    Use x^2/(df+x^2) directly. Subtracting the two CDFs would lose tiny areas
    even at this working precision. Scale the bracket by the central density.
    """
    digits = 82
    with mp.workdps(digits):
        def width(df, area):
            nu, p = mp.mpf(df), mp.mpf(area)
            if not p:
                return 0.0

            def mass(x):
                return mp.betainc(mp.mpf("0.5"), nu / 2, 0, x*x / (nu + x*x), regularized=True)

            high = p / (2 * t_density(0, nu))
            while mass(high) < p:
                high *= 2
            return float(solve(mass, p, 0, high))

        rows = []
        for df in (0.25, 1, 2, 3, 39.75, 40, 2_000_000):
            for pivot in (0.25, 0.5, 0.75):
                for prob in (math.nextafter(pivot, 0), pivot, math.nextafter(pivot, 1)):
                    area = 2 * mp.mpf(prob) - 1
                    value = math.copysign(width(df, abs(area)), area)
                    rows.append([df, prob, value, width(df, prob)])
            for area in (1e-300, 1e-20, 1e-16, 1e-9, 0.01):
                rows.append([df, area, None, width(df, area)])
        for df, area in ((1e-20, 1e-20), (1e-20, 3e-19), (1e-300, 1e-300)):
            rows.append([df, area, None, width(df, area)])
    return {"digits": digits, "rows": rows}


json.dump({"source": "scripts/distribution_functions_oracle.py", "mpmath": mp.__version__, "digits": 60, "seed": SEED,
           "cases": CASES, "normalInverse": inverse_normal_reference(),
           "studentInverse": inverse_student_reference()}, sys.stdout, ensure_ascii=False, indent=0)
print()

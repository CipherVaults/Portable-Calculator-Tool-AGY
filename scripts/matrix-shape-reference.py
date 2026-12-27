"""Independent answers for rectangular matrices, from Python integers and fractions.

Standard library only. No calculator code or observed answer is read here.
Run through matrix-shape-reference.mjs. Every sum has at most 34 digits, so
the calculator's decimal answer has to be equal, not only close.
"""
import json
import random
from fractions import Fraction as F

SEED = 27122026
SIDES = range(1, 17)
rng = random.Random(SEED)


def number(places):
    return F(rng.randint(-9999, 9999), 10 ** rng.randint(0, places))


def matrix(rows, cols, cx):
    return [[(number(3), number(3) if cx and rng.random() < 0.8 else F(0)) for _ in range(cols)] for _ in range(rows)]


def text(x):
    """Exact decimal digits. Only powers of ten occur below the line."""
    sign, x = "-" if x < 0 else "", abs(x)
    whole, rest = divmod(x.numerator, x.denominator)
    out = ""
    while rest:
        digit, rest = divmod(rest * 10, x.denominator)
        out += str(digit)
    return sign + str(whole) + ("." + out if out else "")


def plain(m, cx):
    return [[[text(a), text(b)] if cx else text(a) for a, b in row] for row in m]


add = lambda x, y: (x[0] + y[0], x[1] + y[1])
times = lambda x, y: (x[0] * y[0] - x[1] * y[1], x[0] * y[1] + x[1] * y[0])


def product(a, b):
    out = []
    for row in a:
        line = []
        for c in range(len(b[0])):
            total = (F(0), F(0))
            for r, x in enumerate(row):
                total = add(total, times(x, b[r][c]))
            line.append(total)
        out.append(line)
    return out


cases = []


def case(op, a, b, cx, expected, **more):
    req = {"action": op, ("aComplex" if cx else "a"): plain(a, cx)}
    if b is not None:
        req["bComplex" if cx else "b"] = plain(b, cx)
    cases.append({"req": {**req, **more}, "expected": expected if expected is None else plain(expected, cx)})


for rows in SIDES:
    for cols in SIDES:
        for cx in (False, True):
            a = matrix(rows, cols, cx)
            case("transpose", a, None, cx, [[a[r][c] for r in range(rows)] for c in range(cols)])
            s = (number(2), number(2) if cx else F(0))
            scalar = {"scalarComplex": [text(v) for v in s]} if cx else {"scalar": text(s[0])}
            case("scale", a, None, cx, [[times(x, s) for x in row] for row in a], **scalar)
            b = matrix(rows, cols, cx)
            case("add", a, b, cx, [[add(x, y) for x, y in zip(p, q)] for p, q in zip(a, b)])
            case("sub", a, b, cx, [[(x[0] - y[0], x[1] - y[1]) for x, y in zip(p, q)] for p, q in zip(a, b)])
            i, j = rng.randrange(rows), rng.randrange(rows)
            swapped = [row[:] for row in a]
            swapped[i], swapped[j] = swapped[j], swapped[i]
            case("rowSwap", a, None, cx, swapped, rowA=i, rowB=j)
            scaled = [row[:] for row in a]
            scaled[i] = [times(x, s) for x in scaled[i]]
            case("rowScale", a, None, cx, scaled, rowA=i, **scalar)
            added = [row[:] for row in a]
            added[i] = [add(x, times(s, y)) for x, y in zip(a[i], a[j])]
            case("rowAdd", a, None, cx, added, rowA=i, rowB=j, **scalar)
            case("rowSwap", a, None, cx, None, rowA=i, rowB=rows)
            p = rng.choice(SIDES)
            b = matrix(cols, p, cx)
            case("mul", a, b, cx, product(a, b))
            b = matrix(rows, p, cx)
            case("augment", a, b, cx, [x + y for x, y in zip(a, b)] if cols + p <= 16 else None)
            # A second matrix that does not fit has to be refused, never cut or filled.
            r, c = rng.choice(SIDES), rng.choice(SIDES)
            b = matrix(r, c, cx)
            if (r, c) != (rows, cols):
                case("add", a, b, cx, None)
                case("sub", a, b, cx, None)
            if r != cols:
                case("mul", a, b, cx, None)
            if r != rows:
                case("augment", a, b, cx, None)
            if rows != cols:
                for op in ("det", "inverse", "identity", "eigen"):
                    case(op, a, None, cx, None)
                case("pow", a, None, cx, None, exponent=2)
        real = matrix(rows, cols, False)
        cases.append({"req": {"action": "abs", "a": plain(real, False)},
                      "expected": [[text(abs(x)) for x, _ in row] for row in real]})
for rows, cols in ((17, 1), (1, 17), (17, 17), (999, 1), (1, 999)):
    case("transpose", matrix(rows, cols, False), None, False, None)
for ragged in ([["1", "2"], ["3"]], [[]], []):
    cases.append({"req": {"action": "transpose", "a": ragged}, "expected": None})

print(json.dumps({"seed": SEED, "cases": cases}))

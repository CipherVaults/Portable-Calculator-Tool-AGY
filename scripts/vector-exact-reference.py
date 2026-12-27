#!/usr/bin/env python3
"""Expected exact forms of vector answers, worked out without the app.

SymPy simplifies the roots and mpmath gives the decimals. An angle counts as
exact only if 400 digits of it agree with a twelfth of a half turn or a
multiple of that. Tested with sympy 1.14.0 and mpmath 1.3.0.

  python3 scripts/vector-exact-reference.py            write the fixture
  python3 scripts/vector-exact-reference.py 20000 7    print random cases (count, seed)
"""
import json
import random
import sys
from fractions import Fraction
from pathlib import Path

import mpmath
import sympy

mpmath.mp.dps = 400
UNITS = {"deg": 180, "grad": 200, "rad": None}


def digits(text):
    """Significant digits as typed, without zeros at either end."""
    return len(text.lower().split("e")[0].replace(".", "").lstrip("+-").strip("0"))


def rational(value):
    value = Fraction(value)
    return sympy.Rational(value.numerator, value.denominator)


def spell(value):
    """(text, places, has a root) of c, c*sqrt(r) or c*pi."""
    factor, rest = sympy.sympify(value).as_coeff_Mul()
    top, bottom = abs(factor.p), factor.q
    root = rest.args[0] if rest.is_Pow else None
    names = [f"sqrt({root})"] if root else ["pi"] if rest == sympy.pi else []
    if not names:
        assert rest == 1, value
    text = "*".join(([] if top == 1 and names else [str(top)]) + names)
    text = ("-" if factor < 0 else "") + text + (f"/{bottom}" if bottom != 1 else "")
    places = len(str(top) + (str(root) if root else "") + (f"/{bottom}" if bottom != 1 else ""))
    return text, places, root is not None


def number(x):
    return mpmath.mpf(x.numerator) / x.denominator if isinstance(x, Fraction) else mpmath.mpf(sympy.N(x, 420))


def decimal34(x):
    return "0" if x == 0 else mpmath.nstr(x, 34, min_fixed=-6, max_fixed=34).removesuffix(".0")


def answer(case):
    """(exact values or None, decimals) for one request, or None if it has no answer."""
    a = [Fraction(x) for x in case["a"]]
    b = [Fraction(x) for x in case.get("b", [])]
    dot = lambda x, y: sum(p * q for p, q in zip(x, y))
    cross = lambda i, j: a[i] * b[j] - a[j] * b[i]
    action = case["action"]
    if action == "norm":
        exact = [sympy.sqrt(rational(dot(a, a)))]
    elif action == "unit":
        if not any(a):
            return None
        size = sympy.sqrt(rational(dot(a, a)))
        exact = [rational(x) / size for x in a]
    elif action == "dot":
        exact = [rational(dot(a, b))]
    elif action in ("add", "sub"):
        exact = [rational(x + y if action == "add" else x - y) for x, y in zip(a, b)]
    elif action == "scale":
        exact = [rational(x * Fraction(case["scalar"])) for x in a]
    elif action == "cross":
        exact = [rational(x) for x in ((0, 0, cross(0, 1)) if len(a) == 2 else (cross(1, 2), cross(2, 0), cross(0, 1)))]
    else:
        if not any(a) or not any(b):
            return None
        x, y = [mpmath.sqrt(number(dot(v, v))) for v in (a, b)]
        # The half-angle form keeps its digits near 0 and near a half turn.
        u, v = [number(p) / x for p in a], [number(q) / y for q in b]
        length = lambda w: mpmath.sqrt(sum(p * p for p in w))
        turn = 2 * mpmath.atan2(length([p - q for p, q in zip(u, v)]), length([p + q for p, q in zip(u, v)]))
        twelfth = turn / mpmath.pi * 12
        near = int(mpmath.nint(twelfth))
        half = UNITS[case["angleUnit"]]
        if abs(twelfth - near) < mpmath.mpf(10) ** -180:
            exact = [sympy.Rational(near, 12) * (half or sympy.pi)]
        else:
            return None, [decimal34(turn / mpmath.pi * half if half else turn)]
    return exact, [decimal34(number(x)) for x in exact]


def expected(case):
    solved = answer(case)
    if solved is None:
        return None
    exact, values = solved
    typed = case["a"] + case.get("b", []) + ([case["scalar"]] if "scalar" in case else [])
    if exact is not None:
        forms = [spell(x) for x in exact]
        short = all(digits(part) <= 15 for x in typed for part in x.split("/"))
        exact = [text for text, _, _ in forms] if short and all(p <= (16 if r else 10) for _, p, r in forms) else None
    return {**case, "value": values if case["action"] in ("unit", "add", "sub", "scale", "cross") else values[0], "exact": exact}


def request(action, a, b=None, unit="deg", scalar=None):
    case = {"action": action, "a": [str(x) for x in a]}
    if b is not None:
        case["b"] = [str(x) for x in b]
    if scalar is not None:
        case["scalar"] = str(scalar)
    if action == "angle":
        case["angleUnit"] = unit
    return case


def fixed():
    for unit in UNITS:
        yield request("angle", [1, 1], [-1, 1], unit)  # guide p. 279
        for a, b in [
            ([1, 0], [0, 1]), ([1, 0], [1, 1]), ([1, 0], [-1, 1]), ([2, 3], [4, 6]), ([2, 3], [-4, -6]),
            ([1, 1, 0], [1, 0, 1]), ([1, 1, 0], [-1, 0, 1]), ([2, 1, 1], [1, 1, 0]), ([2, 1, 1], [-1, -1, 0]),
            ([1, 2, 3], [3, 2, 1]), ([1, 0], [1, "1e-14"]), ([1, 1], ["1.00000000000001", 1]),
            ([1, 0], ["1e-14", 1]), ([1, 1, 0], [1, "0.00000000000001", 1]), ([1, 2], ["-2", "1.00000000000001"]),
            (["1e200", "1e200"], [0, "3e-200"]), (["0.1", "0.2"], ["0.3", "0.6"]), (["1/3", "2/3"], [1, 2]),
            (["1/3", "2/3"], ["0.333333333333333", "0.666666666666667"]),
            (["0.3333333333333333333333333333333333", "0.6666666666666666666666666666666667"], [1, 2]),
            ([1, 1, 1, 1], [1, 1, 1, -1]), ([3], [-2]), ([0, 0, 1], [0, 0, 1]),
            # These differ from an exact angle after the engine's 34 digits.
            (["1e40", 1], [0, 1]), ([1, "1e-40"], [1, 1]), ([1, "1e-40"], [-1, 0]),
        ]:
            yield request("angle", a, b, unit)
    for a in [
        [1, 3], [5, 5], [3, 4], [1, 2, 2], [1, 2, 3], [-1, -1], [0, 0, -7], [2], [1] * 16, ["0.1", "0.2"], ["0.5", "0.5"],
        ["1/3", "2/3", "2/3"], ["1/2", "1/3"], ["-2/7", "3/7"], ["3e200", "3e200"], ["3e-300", "4e-300"], ["1e200", "1e-200"],
        [1, "1.00000000000001"], [3, "4.00000000000001"], ["999999999999999", 1], [10007, 10007 * 7], [100160063, 0],
        ["0.7071067811865476", "0.7071067811865476"], ["0.7071067811865475244008443621048491"] * 2,
        [123456, 654321], ["1.50", "2.0"], [12, 24, 36], ["1234567", "7654321"],
        [2, 4, 5], [1, 4, 1], [7599, 99760], [0, 1, 1], [1, 0, -1], [1, "1e-20"], [1, 1, "1e-20"],
    ]:
        yield request("norm", a)
        yield request("unit", a)
    for zero in ([0, 0], ["0.00", "0e5", "-0"]):
        yield request("norm", zero)
    pairs = [
        ([1, 2], [3, 4]), ([1, 2, 3], [4, 5, 6]), (["0.1", "0.2"], ["0.3", "0.4"]), (["1/3", "1/6"], ["2/3", "-1/2"]),
        (["1e20", 1], [1, "-1e20"]), ([1, 2], [2, 4]), (["0.123456789", 1], [1, 1]), (["0.333333333333333", 0], [3, 0]),
        (["1/3", "1/3", "1/3"], [1, 1, 1]), ([0, 0, 0], [1, 2, 3]),
    ]
    for a, b in pairs:
        for action in ("dot", "cross", "add", "sub"):
            yield request(action, a, b)
        yield request("scale", a, scalar="1/3")
        yield request("scale", b, scalar="-0.75")


# Directions whose angles are whole multiples of 30 or 45 degrees.
ANGLED = [([1, 0, 0], [0, 1, 0]), ([1, 1, 0], [1, 0, 1]), ([1, 1, 0], [1, 0, 0]), ([2, 1, 1], [1, 1, 0]), ([1, 2, 2], [1, 2, 2]),
          ([1, 1], [1, 0]), ([1, 2], [-2, 1]), ([3, 1], [1, 2]), ([1, 1, 2], [2, -1, 1]), ([1, 2, 1], [1, 1, 0])]


def drawn(count, seed):
    pick = random.Random(seed)

    # The parts of a vector stay within 40 powers of ten of each other, so that
    # 400 digits can tell every angle from a neighbouring exact one.
    def cell(style, power=0):
        n = pick.randint(-12, 12)
        if style == "small":
            return str(n)
        if style == "decimal":
            return str(Fraction(n * pick.randint(1, 9), 1)) if pick.random() < 0.2 else f"{n * pick.randint(1, 99) / 100:.2f}"
        if style == "fraction":
            return f"{n}/{pick.randint(1, 12)}"
        if style == "large":
            return f"{n}e{power + pick.randint(-20, 20)}"
        return ("-" if n < 0 else "") + str(pick.randint(1, 10 ** pick.randint(1, 15) - 1))

    for _ in range(count):
        style = pick.choice(["small"] * 4 + ["decimal", "fraction", "large", "long"])
        action = pick.choice(["norm", "norm", "unit", "unit", "angle", "angle", "angle", "dot", "cross", "add", "sub", "scale"])
        size = pick.choice([2, 2, 3, 3, 3, 4, 7, 16]) if action != "cross" else pick.choice([2, 3])
        powers = [pick.randint(-250, 250) for _ in range(2)]
        a, b = ([cell(style, power) for _ in range(size)] for power in powers)
        if action == "angle" and pick.random() < 0.6:
            a, b = (list(v) for v in pick.choice(ANGLED))
            order = pick.sample(range(len(a)), len(a))
            signs = [pick.choice([1, -1]) for _ in a]
            p, q = (pick.choice([1, 2, 3, 7, 10 ** pick.randint(0, 12)]) * pick.choice([1, -1]) for _ in range(2))
            a, b = [a[i] * signs[i] * p for i in order], [b[i] * signs[i] * q for i in order]
            if pick.random() < 0.4:  # one step away from the exact case
                i = pick.randrange(len(b))
                places = max(0, 14 - max(len(str(abs(x))) for x in b))
                b[i] = f"{b[i] * 10 ** places + pick.choice([1, -1])}e-{places}"
        elif action in ("norm", "unit") and pick.random() < 0.15:
            a = ["3", f"4.{'0' * pick.randint(3, 13)}1"]
        yield request(action, a, b if action not in ("norm", "unit", "scale") else None, pick.choice(list(UNITS)),
                      cell(style) if action == "scale" else None)


if len(sys.argv) > 1:
    for case in drawn(int(sys.argv[1]), int(sys.argv[2])):
        result = expected(case)
        if result:
            print(json.dumps(result))
else:
    rows = [row for row in map(expected, fixed()) if row]
    target = Path(__file__).parent / "fixtures" / "vector-exact-references.json"
    target.write_text("[\n" + ",\n".join(json.dumps(row) for row in rows) + "\n]\n", encoding="utf-8", newline="\n")
    print(len(rows), "cases,", sum(row["exact"] is not None for row in rows), "with an exact form")

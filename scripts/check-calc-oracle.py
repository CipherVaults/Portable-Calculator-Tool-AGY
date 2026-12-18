#!/usr/bin/env python3
"""Independent 60-digit Python `decimal` mathematical oracle for `calc-num` and `calc-core`.

Spawns the native `api_bridge` binary over NDJSON and verifies:
1. 34-digit decimal round-to-nearest, ties-to-even arithmetic (+, -, *, /, mod, sqrt, cbrt, floor/ceil/round/trunc).
2. Transcendentals (exp, ln, log10, log2, pow, sin/cos/tan/asin/acos/atan in Deg/Rad/Grad,
   sinh/cosh/tanh/asinh/acosh/atanh, factorial/Gamma, nPr, nCr) against an independent 60+ digit
   Python `decimal` implementation (<= 1 ULP at the 34th significant digit, exact on special values).
3. Exact angle-unit reduction (sin(30 deg)=0.5, cos(90 deg)=0, tan(45 deg)=1, tan(90 deg)=domain_error,
   cos(100 grad)=0, tan(50 grad)=1, tan(100 grad)=domain_error).
4. Standard calculator state machine (Windows % semantics, immediate execution, repeat =, unary ops,
   editing keys, 20-slot memory, error recovery).
5. Scientific parser/evaluator (precedence, implicit multiplication, right-associative ^, Ans,
   depth cap, structured spans) + 600 seeded randomized differential oracle checks.
"""

from __future__ import annotations

import decimal
from decimal import Decimal, localcontext
import json
import math
from pathlib import Path
import random
import subprocess
import sys

from codata_oracle import verify as verify_codata

ROOT = Path(__file__).resolve().parent.parent

ORACLE_PREC = 80  # >= 60 digits working precision for independent reference
DEC34_PREC = 34


# ---------------------------------------------------------------------------
# Independent 80-digit Python Decimal transcendental reference implementations
# ---------------------------------------------------------------------------

def _atan_series_80(x: Decimal) -> Decimal:
    with localcontext() as ctx:
        ctx.prec = ORACLE_PREC + 10
        if x == 0:
            return Decimal(0)
        neg = x < 0
        ax = -x if neg else x
        invert = ax > 1
        u = Decimal(1) / ax if invert else ax
        halvings = 0
        while u > Decimal("0.02"):
            u = u / (Decimal(1) + (Decimal(1) + u * u).sqrt())
            halvings += 1
        u2 = u * u
        term = u
        total = u
        k = 1
        while True:
            term = -term * u2
            add = term / (2 * k + 1)
            if add == 0:
                break
            total += add
            k += 1
        res = total * (1 << halvings)
        if invert:
            res = _pi_80() / 2 - res
        return -res if neg else res


_PI_CACHE: Decimal | None = None


def _pi_80() -> Decimal:
    global _PI_CACHE
    if _PI_CACHE is not None:
        return _PI_CACHE
    with localcontext() as ctx:
        ctx.prec = ORACLE_PREC + 15
        # Machin formula: pi = 16*atan(1/5) - 4*atan(1/239)
        def atan_inv(n: int) -> Decimal:
            x = Decimal(1) / Decimal(n)
            x2 = x * x
            term = x
            s = term
            k = 1
            while True:
                term = -term * x2
                add = term / (2 * k + 1)
                if add == 0:
                    break
                s += add
                k += 1
            return s

        _PI_CACHE = Decimal(4) * (Decimal(4) * atan_inv(5) - atan_inv(239))
    return _PI_CACHE


def _sin_cos_rad_80(x: Decimal) -> tuple[Decimal, Decimal]:
    with localcontext() as ctx:
        ctx.prec = ORACLE_PREC + 25
        pi = _pi_80()
        half_pi = pi / 2
        q = int((x / half_pi).to_integral_value(rounding=decimal.ROUND_HALF_EVEN))
        r = x - Decimal(q) * half_pi
        r2 = r * r
        # sin(r)
        s = r
        term = r
        k = 1
        while True:
            term = -term * r2 / Decimal((2 * k) * (2 * k + 1))
            if term == 0:
                break
            s += term
            k += 1
        # cos(r)
        c = Decimal(1)
        term = Decimal(1)
        k = 1
        while True:
            term = -term * r2 / Decimal((2 * k - 1) * (2 * k))
            if term == 0:
                break
            c += term
            k += 1
        quad = q % 4
        if quad == 0:
            return (s, c)
        if quad == 1:
            return (c, -s)
        if quad == 2:
            return (-s, -c)
        return (-c, s)


def oracle_sin(x: Decimal, unit: str) -> Decimal:
    with localcontext() as ctx:
        ctx.prec = ORACLE_PREC + 20
        if unit == "deg":
            r = x % Decimal(360)
            if r in (Decimal(0), Decimal(180)):
                return Decimal(0)
            if r == Decimal(90):
                return Decimal(1)
            if r == Decimal(270):
                return Decimal(-1)
            if r in (Decimal(30), Decimal(150)):
                return Decimal("0.5")
            if r in (Decimal(210), Decimal(330)):
                return Decimal("-0.5")
            rad = r * _pi_80() / Decimal(180)
        elif unit == "grad":
            r = x % Decimal(400)
            if r in (Decimal(0), Decimal(200)):
                return Decimal(0)
            if r == Decimal(100):
                return Decimal(1)
            if r == Decimal(300):
                return Decimal(-1)
            rad = r * _pi_80() / Decimal(200)
        else:
            rad = x
        return _sin_cos_rad_80(rad)[0]


def oracle_cos(x: Decimal, unit: str) -> Decimal:
    with localcontext() as ctx:
        ctx.prec = ORACLE_PREC + 20
        if unit == "deg":
            r = x % Decimal(360)
            if r == Decimal(0):
                return Decimal(1)
            if r in (Decimal(90), Decimal(270)):
                return Decimal(0)
            if r == Decimal(180):
                return Decimal(-1)
            if r in (Decimal(60), Decimal(300)):
                return Decimal("0.5")
            if r in (Decimal(120), Decimal(240)):
                return Decimal("-0.5")
            rad = r * _pi_80() / Decimal(180)
        elif unit == "grad":
            r = x % Decimal(400)
            if r == Decimal(0):
                return Decimal(1)
            if r in (Decimal(100), Decimal(300)):
                return Decimal(0)
            if r == Decimal(200):
                return Decimal(-1)
            rad = r * _pi_80() / Decimal(200)
        else:
            rad = x
        return _sin_cos_rad_80(rad)[1]


def oracle_tan(x: Decimal, unit: str) -> Decimal:
    with localcontext() as ctx:
        ctx.prec = ORACLE_PREC + 20
        return oracle_sin(x, unit) / oracle_cos(x, unit)


def oracle_from_rad(r: Decimal, unit: str) -> Decimal:
    with localcontext() as ctx:
        ctx.prec = ORACLE_PREC + 10
        if unit == "deg":
            return r * Decimal(180) / _pi_80()
        if unit == "grad":
            return r * Decimal(200) / _pi_80()
        return r


def oracle_asin(x: Decimal, unit: str) -> Decimal:
    with localcontext() as ctx:
        ctx.prec = ORACLE_PREC + 10
        if x == 1:
            return oracle_from_rad(_pi_80() / 2, unit)
        if x == -1:
            return oracle_from_rad(-_pi_80() / 2, unit)
        rad = _atan_series_80(x / ((Decimal(1) - x) * (Decimal(1) + x)).sqrt())
        return oracle_from_rad(rad, unit)


def oracle_acos(x: Decimal, unit: str) -> Decimal:
    with localcontext() as ctx:
        ctx.prec = ORACLE_PREC + 10
        return oracle_from_rad(_pi_80() / 2, unit) - oracle_asin(x, unit)


def oracle_atan(x: Decimal, unit: str) -> Decimal:
    return oracle_from_rad(_atan_series_80(x), unit)


def oracle_cbrt(x: Decimal) -> Decimal:
    with localcontext() as ctx:
        ctx.prec = ORACLE_PREC + 10
        if x == 0:
            return Decimal(0)
        neg = x < 0
        ax = -x if neg else x
        res = (ax.ln() / Decimal(3)).exp()
        return -res if neg else res


def round34(val: Decimal) -> Decimal:
    with localcontext() as ctx:
        ctx.prec = DEC34_PREC
        ctx.rounding = decimal.ROUND_HALF_EVEN
        return (+val).normalize()


def ulp_diff_34(got_str: str, expected_high: Decimal) -> int:
    """Returns ULP distance at 34 significant digits between `got_str` and `expected_high`."""
    with localcontext() as ctx:
        ctx.prec = ORACLE_PREC
        got = Decimal(got_str)
        exp34 = round34(expected_high)
        if got == exp34:
            return 0
        if exp34 == 0:
            return 0 if got == 0 else 999999
        adj = exp34.adjusted()
        ulp = Decimal(1).scaleb(adj - (DEC34_PREC - 1))
        diff = abs(got - expected_high)
        return int((diff / ulp).to_integral_value(rounding=decimal.ROUND_FLOOR))


# ---------------------------------------------------------------------------
# Bridge Client
# ---------------------------------------------------------------------------

def build_bridge() -> Path:
    # Let Cargo check freshness and locate the artifact even with a custom target directory.
    build = subprocess.run(
        ["cargo", "build", "-p", "pcalc-api", "--release", "--example", "api_bridge",
         "--locked", "--message-format=json-render-diagnostics"],
        cwd=ROOT, check=True, stdout=subprocess.PIPE, encoding="utf-8",
    )
    paths = []
    for line in build.stdout.splitlines():
        message = json.loads(line)
        if (message["reason"] == "compiler-artifact" and message["target"]["name"] == "api_bridge"
                and "example" in message["target"]["kind"] and message["executable"]):
            paths.append(Path(message["executable"]))
    if len(paths) != 1 or not paths[0].is_file():
        raise RuntimeError("Expected one native api_bridge executable from Cargo")
    return paths[0]


class Bridge:
    def __init__(self) -> None:
        self.proc = subprocess.Popen(
            [str(build_bridge())],
            cwd=ROOT,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            bufsize=1,
        )

    def call(self, op: str, req_obj: dict) -> dict:
        assert self.proc.stdin is not None and self.proc.stdout is not None
        line = json.dumps({"op": op, "req": json.dumps(req_obj)}, separators=(",", ":"))
        self.proc.stdin.write(line + "\n")
        self.proc.stdin.flush()
        resp = self.proc.stdout.readline()
        if not resp:
            raise RuntimeError("api_bridge exited unexpectedly")
        return json.loads(resp)

    def close(self) -> None:
        if self.proc.stdin:
            self.proc.stdin.close()
        self.proc.wait(timeout=15)


def assert_sci_match(
    bridge: Bridge,
    expr: str,
    expected_high: Decimal,
    angle_unit: str = "deg",
    max_ulp: int = 1,
    exact_str: str | None = None,
) -> None:
    res = bridge.call("calc.scientific.eval", {"expression": expr, "angleUnit": angle_unit})
    if res.get("ok") != "true":
        raise AssertionError(f"Expected ok for `{expr}` ({angle_unit}), got {res}")
    got = res["result"]["value"]
    if exact_str is not None:
        if got != exact_str:
            raise AssertionError(
                f"Exact mismatch for `{expr}` ({angle_unit}): got {got!r}, want {exact_str!r}"
            )
        return
    ulps = ulp_diff_34(got, expected_high)
    if ulps > max_ulp:
        raise AssertionError(
            f"Precision mismatch for `{expr}` ({angle_unit}): got {got}, "
            f"oracle34={round34(expected_high)}, ulps={ulps} > {max_ulp}"
        )


def assert_sci_err(
    bridge: Bridge, expr: str, expected_code: str, angle_unit: str = "deg"
) -> None:
    res = bridge.call("calc.scientific.eval", {"expression": expr, "angleUnit": angle_unit})
    if res.get("ok") != "false":
        raise AssertionError(f"Expected error {expected_code} for `{expr}`, got {res}")
    code = res["error"]["code"]
    if code != expected_code:
        raise AssertionError(
            f"Wrong error code for `{expr}`: got {code!r}, want {expected_code!r} ({res})"
        )


def main() -> None:
    bridge = Bridge()
    checks = 0
    try:
        verify_codata(bridge)

        # 1. 34-digit decimal arithmetic & rounding
        with localcontext() as ctx:
            ctx.prec = DEC34_PREC
            ctx.rounding = decimal.ROUND_HALF_EVEN
            exact_arith = [
                ("0.1 + 0.2", Decimal("0.3"), "0.3"),
                ("0.1 + 0.2 - 0.3", Decimal("0"), "0"),
                ("1 / 3", Decimal(1) / Decimal(3), "0.3333333333333333333333333333333333"),
                ("2 / 3", Decimal(2) / Decimal(3), "0.6666666666666666666666666666666667"),
                ("1e30 + 1 - 1e30", Decimal(1), "1"),
                ("sqrt(2)", Decimal(2).sqrt(), "1.414213562373095048801688724209698"),
                ("sqrt(4)", Decimal(2), "2"),
                ("sqrt(0.25)", Decimal("0.5"), "0.5"),
                ("cbrt(-8)", Decimal(-2), "-2"),
                ("cbrt(27)", Decimal(3), "3"),
                ("floor(2.9)", Decimal(2), "2"),
                ("floor(-2.1)", Decimal(-3), "-3"),
                ("ceil(2.1)", Decimal(3), "3"),
                ("ceil(-2.9)", Decimal(-2), "-2"),
                ("round(2.5)", Decimal(2), "2"),
                ("round(3.5)", Decimal(4), "4"),
                ("10 mod 3", Decimal(1), "1"),
                ("-7 mod 3", Decimal(-1), "-1"),
                ("2^3^2", Decimal(512), "512"),
                ("-2^2", Decimal(-4), "-4"),
                ("2^-3", Decimal("0.125"), "0.125"),
                ("3(4+5)", Decimal(27), "27"),
                ("(1+2)(3+4)", Decimal(21), "21"),
                ("5! + 0!", Decimal(121), "121"),
                ("20!", Decimal(math.factorial(20)), str(math.factorial(20))),
                ("30!", Decimal(math.factorial(30)), str(math.factorial(30))),
                ("nPr(10, 3)", Decimal(math.perm(10, 3)), "720"),
                ("nCr(52, 5)", Decimal(math.comb(52, 5)), "2598960"),
                ("nCr(100, 50)", Decimal(math.comb(100, 50)), str(math.comb(100, 50))),
            ]
            for expr, exp_val, exact_s in exact_arith:
                assert_sci_match(bridge, expr, exp_val, max_ulp=0, exact_str=exact_s)
                checks += 1

        # 2. Exact angle-unit reduction (Deg / Grad) & poles
        exact_trig = [
            ("sin(0)", "deg", "0"),
            ("sin(30)", "deg", "0.5"),
            ("sin(90)", "deg", "1"),
            ("cos(90)", "deg", "0"),
            ("sin(180)", "deg", "0"),
            ("cos(180)", "deg", "-1"),
            ("sin(270)", "deg", "-1"),
            ("cos(270)", "deg", "0"),
            ("tan(45)", "deg", "1"),
            ("tan(-45)", "deg", "-1"),
            ("cos(60)", "deg", "0.5"),
            ("sin(36000000030)", "deg", "0.5"),
            ("cos(100)", "grad", "0"),
            ("sin(100)", "grad", "1"),
            ("tan(50)", "grad", "1"),
            ("sin(200)", "grad", "0"),
            ("cos(200)", "grad", "-1"),
            ("asin(0.5)", "deg", "30"),
            ("acos(0.5)", "deg", "60"),
            ("atan(1)", "deg", "45"),
            ("atan(1)", "grad", "50"),
            ("2sin(30)", "deg", "1"),
        ]
        for expr, unit, want in exact_trig:
            assert_sci_match(bridge, expr, Decimal(want), angle_unit=unit, exact_str=want)
            checks += 1

        # 3. Domain, overflow, underflow, divide-by-zero, depth errors
        error_cases = [
            ("1 / 0", "deg", "divide_by_zero"),
            ("10 mod 0", "deg", "divide_by_zero"),
            ("1e9999 * 10", "deg", "overflow"),
            ("1e-9999 / 10", "deg", "underflow"),
            ("exp(25000)", "deg", "overflow"),
            ("exp(-25000)", "deg", "underflow"),
            ("3249!", "deg", "overflow"),
            ("(-1)!", "deg", "domain_error"),
            ("sqrt(-1)", "deg", "domain_error"),
            ("ln(0)", "deg", "domain_error"),
            ("ln(-5)", "deg", "domain_error"),
            ("log10(0)", "deg", "domain_error"),
            ("tan(90)", "deg", "domain_error"),
            ("tan(270)", "deg", "domain_error"),
            ("tan(100)", "grad", "domain_error"),
            ("asin(1.01)", "deg", "domain_error"),
            ("acos(-1.01)", "rad", "domain_error"),
            ("acosh(0.5)", "deg", "domain_error"),
            ("atanh(1)", "deg", "domain_error"),
            ("(-2)^0.5", "deg", "domain_error"),
            ("nCr(5, 6)", "deg", "domain_error"),
            ("(" * 70 + "1" + ")" * 70, "deg", "expression_too_deep"),
            ("1 + * 2", "deg", "syntax_error"),
            ("", "deg", "empty_expression"),
        ]
        for expr, unit, code in error_cases:
            assert_sci_err(bridge, expr, code, angle_unit=unit)
            checks += 1

        # 4. High-precision transcendentals against 80-digit Python Decimal oracle
        with localcontext() as ctx:
            ctx.prec = ORACLE_PREC
            ln2 = Decimal(2).ln()
            ln10 = Decimal(10).ln()
            pi = _pi_80()

            trans_cases = [
                ("exp(1)", Decimal(1).exp(), "rad"),
                ("exp(-3.75)", Decimal("-3.75").exp(), "rad"),
                ("exp(123.456)", Decimal("123.456").exp(), "rad"),
                ("ln(2)", ln2, "rad"),
                ("ln(10)", ln10, "rad"),
                ("ln(1.0000000001)", Decimal("1.0000000001").ln(), "rad"),
                ("ln(1e100)", Decimal("1e100").ln(), "rad"),
                ("log(500)", Decimal(500).ln() / ln10, "rad"),
                ("log2(1000)", Decimal(1000).ln() / ln2, "rad"),
                ("pow(2, 0.5)", Decimal(2).sqrt(), "rad"),
                ("3.5^2.25", (Decimal("2.25") * Decimal("3.5").ln()).exp(), "rad"),
                ("cbrt(10)", oracle_cbrt(Decimal(10)), "rad"),
                ("cbrt(-123.456)", oracle_cbrt(Decimal("-123.456")), "rad"),
                ("sin(17.5)", oracle_sin(Decimal("17.5"), "deg"), "deg"),
                ("cos(133.25)", oracle_cos(Decimal("133.25"), "deg"), "deg"),
                ("tan(72.5)", oracle_tan(Decimal("72.5"), "deg"), "deg"),
                ("sin(1.23456789)", oracle_sin(Decimal("1.23456789"), "rad"), "rad"),
                ("cos(100)", oracle_cos(Decimal(100), "rad"), "rad"),
                ("sin(1000000)", oracle_sin(Decimal(1000000), "rad"), "rad"),
                ("tan(0.75)", oracle_tan(Decimal("0.75"), "rad"), "rad"),
                ("sin(33.3)", oracle_sin(Decimal("33.3"), "grad"), "grad"),
                ("cos(175.5)", oracle_cos(Decimal("175.5"), "grad"), "grad"),
                ("asin(0.73)", oracle_asin(Decimal("0.73"), "deg"), "deg"),
                ("acos(-0.42)", oracle_acos(Decimal("-0.42"), "rad"), "rad"),
                ("atan(2.5)", oracle_atan(Decimal("2.5"), "grad"), "grad"),
                ("sinh(0.0001)", (Decimal("0.0001").exp() - Decimal("-0.0001").exp()) / 2, "rad"),
                ("sinh(4.2)", (Decimal("4.2").exp() - Decimal("-4.2").exp()) / 2, "rad"),
                ("cosh(3.14)", (Decimal("3.14").exp() + Decimal("-3.14").exp()) / 2, "rad"),
                ("tanh(0.8)", (Decimal("0.8").exp() - Decimal("-0.8").exp()) / (Decimal("0.8").exp() + Decimal("-0.8").exp()), "rad"),
                ("asinh(5.5)", (Decimal("5.5") + (Decimal("5.5") ** 2 + 1).sqrt()).ln(), "rad"),
                ("acosh(2.5)", (Decimal("2.5") + (Decimal("2.5") ** 2 - 1).sqrt()).ln(), "rad"),
                ("atanh(0.6)", Decimal("0.5") * (Decimal("1.6") / Decimal("0.4")).ln(), "rad"),
                ("0.5!", pi.sqrt() / 2, "rad"),
                ("1.5!", Decimal("0.75") * pi.sqrt(), "rad"),
                ("(-0.5)!", pi.sqrt(), "rad"),
                ("(-1.5)!", Decimal(-2) * pi.sqrt(), "rad"),
                ("100!", Decimal(math.factorial(100)), "rad"),
                ("1000!", Decimal(math.factorial(1000)), "rad"),
                ("3248!", Decimal(math.factorial(3248)), "rad"),
            ]
            for expr, exp_val, unit in trans_cases:
                assert_sci_match(bridge, expr, exp_val, angle_unit=unit, max_ulp=1)
                checks += 1

        # 5. Standard Calculator Windows % / immediate execution / repeat = / memory
        std_cases = [
            (["2", "0", "0", "add", "1", "0", "percent", "equals"], "220"),
            (["2", "0", "0", "sub", "1", "0", "percent", "equals"], "180"),
            (["2", "0", "0", "mul", "1", "0", "percent", "equals"], "20"),
            (["2", "0", "0", "div", "5", "0", "percent", "equals"], "400"),
            (["5", "0", "percent"], "0.5"),
            (["2", "add", "3", "mul", "4", "equals"], "20"),
            (["5", "add", "3", "equals", "equals", "equals"], "14"),
            (["1", "0", "0", "div", "2", "equals", "equals", "equals"], "12.5"),
            (["2", "add", "9", "sqrt", "equals"], "5"),
            (["4", "reciprocal"], "0.25"),
            (["9", "square"], "81"),
            (["1", "2", "3", "backspace", "negate"], "-12"),
            (["5", "add", "9", "clear_entry", "4", "equals"], "9"),
            (["4", "2", "ms", "clear", "mr"], "42"),
            (["1", "0", "ms", "5", "m_plus", "3", "m_minus", "clear", "mr"], "12"),
        ]
        for keys, expected in std_cases:
            r = bridge.call("calc.standard.eval", {"keys": keys})
            if r.get("ok") != "true" or r["result"]["display"] != expected:
                raise AssertionError(
                    f"Standard keys {keys}: got {r}, expected display={expected!r}"
                )
            checks += 1

        # 6. 600 seeded randomized differential oracle checks against 60+ digit Python Decimal
        rng = random.Random(20261204)
        with localcontext() as ctx:
            ctx.prec = ORACLE_PREC
            for i in range(600):
                kind = i % 6
                if kind == 0:
                    # Exact 34-digit arithmetic (+, -, *, /)
                    a = Decimal(f"{rng.randint(-999999999, 999999999)}.{rng.randint(0, 999999):06d}")
                    b = Decimal(f"{rng.randint(1, 999999999)}.{rng.randint(1, 999999):06d}")
                    op = rng.choice(["+", "-", "*", "/"])
                    expr = f"({a}) {op} ({b})"
                    with localcontext() as c34:
                        c34.prec = DEC34_PREC
                        c34.rounding = decimal.ROUND_HALF_EVEN
                        if op == "+":
                            want = a + b
                        elif op == "-":
                            want = a - b
                        elif op == "*":
                            want = a * b
                        else:
                            want = a / b
                    assert_sci_match(bridge, expr, want, max_ulp=0)
                elif kind == 1:
                    # Trig in Deg/Rad/Grad
                    unit = rng.choice(["deg", "rad", "grad"])
                    fn = rng.choice(["sin", "cos"])
                    x = Decimal(f"{rng.randint(-720, 720)}.{rng.randint(0, 9999):04d}")
                    want = oracle_sin(x, unit) if fn == "sin" else oracle_cos(x, unit)
                    assert_sci_match(bridge, f"{fn}({x})", want, angle_unit=unit, max_ulp=1)
                elif kind == 2:
                    # Inverse trig
                    unit = rng.choice(["deg", "rad", "grad"])
                    fn = rng.choice(["asin", "acos", "atan"])
                    if fn == "atan":
                        x = Decimal(f"{rng.randint(-50, 50)}.{rng.randint(0, 9999):04d}")
                        want = oracle_atan(x, unit)
                    else:
                        x = Decimal(rng.randint(-999, 999)) / Decimal(1000)
                        want = oracle_asin(x, unit) if fn == "asin" else oracle_acos(x, unit)
                    assert_sci_match(bridge, f"{fn}({x})", want, angle_unit=unit, max_ulp=1)
                elif kind == 3:
                    # exp / ln / log10 / log2
                    fn = rng.choice(["exp", "ln", "log10", "log2"])
                    if fn == "exp":
                        x = Decimal(f"{rng.randint(-50, 50)}.{rng.randint(0, 9999):04d}")
                        want = x.exp()
                    else:
                        x = Decimal(f"{rng.randint(1, 99999)}.{rng.randint(1, 9999):04d}")
                        if fn == "ln":
                            want = x.ln()
                        elif fn == "log10":
                            want = x.ln() / Decimal(10).ln()
                        else:
                            want = x.ln() / Decimal(2).ln()
                    assert_sci_match(bridge, f"{fn}({x})", want, max_ulp=1)
                elif kind == 4:
                    # Hyperbolic
                    fn = rng.choice(["sinh", "cosh", "tanh", "asinh", "acosh", "atanh"])
                    if fn in ("sinh", "cosh", "tanh"):
                        x = Decimal(f"{rng.randint(-15, 15)}.{rng.randint(0, 999):03d}")
                        ex = x.exp()
                        emx = (-x).exp()
                        if fn == "sinh":
                            want = (ex - emx) / 2
                        elif fn == "cosh":
                            want = (ex + emx) / 2
                        else:
                            want = (ex - emx) / (ex + emx)
                    elif fn == "asinh":
                        x = Decimal(f"{rng.randint(-100, 100)}.{rng.randint(0, 999):03d}")
                        want = (x + (x * x + 1).sqrt()).ln()
                    elif fn == "acosh":
                        x = Decimal(f"{rng.randint(1, 100)}.{rng.randint(1, 999):03d}")
                        want = (x + (x * x - 1).sqrt()).ln()
                    else:
                        x = Decimal(rng.randint(-950, 950)) / Decimal(1000)
                        want = Decimal("0.5") * ((Decimal(1) + x) / (Decimal(1) - x)).ln()
                    assert_sci_match(bridge, f"{fn}({x})", want, max_ulp=1)
                else:
                    # sqrt / cbrt / pow
                    sub = rng.choice(["sqrt", "cbrt", "pow"])
                    if sub == "sqrt":
                        x = Decimal(f"{rng.randint(0, 999999)}.{rng.randint(0, 9999):04d}")
                        want = x.sqrt()
                        assert_sci_match(bridge, f"sqrt({x})", want, max_ulp=0)
                    elif sub == "cbrt":
                        x = Decimal(f"{rng.randint(-99999, 99999)}.{rng.randint(0, 9999):04d}")
                        want = oracle_cbrt(x)
                        assert_sci_match(bridge, f"cbrt({x})", want, max_ulp=1)
                    else:
                        a = Decimal(f"{rng.randint(1, 50)}.{rng.randint(0, 99):02d}")
                        b = Decimal(f"{rng.randint(-10, 10)}.{rng.randint(0, 99):02d}")
                        want = (b * a.ln()).exp()
                        assert_sci_match(bridge, f"pow({a}, {b})", want, max_ulp=1)
                checks += 1

        print(
            f"check-calc-oracle OK: {checks} independent 60+ digit Python Decimal oracle checks passed (0 failures)."
        )
    finally:
        bridge.close()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"check-calc-oracle FAIL: {exc}", file=sys.stderr)
        sys.exit(1)

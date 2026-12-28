#!/usr/bin/env python3
"""Expected digits for Rnd and RndFix under each display setting.

Written with Python's decimal module at 200 digits. It shares no code with the
engine or the web app. Ties go to the even digit, the rule of the FIX and SCI
displays. Run without arguments to rewrite the fixture, with --check to compare.
"""
from decimal import Context, Decimal, ROUND_HALF_EVEN
import json
from pathlib import Path
import random
import sys

FIXTURE = Path(__file__).parent.parent / "crates/pcalc-api/tests/fixtures/display_rounding.json"
WIDE = Context(prec=200, rounding=ROUND_HALF_EVEN, Emin=-99999, Emax=99999)


def rounded(value, mode, digits):
    x = Decimal(value)
    if mode == "fix":
        place = Decimal((0, (1,), -digits))
    else:
        kept = digits if mode == "sci" else 10
        if not x:
            return x
        place = Decimal((0, (1,), x.adjusted() - kept + 1))
    # A number that already ends at a higher place has nothing to round off.
    if x.as_tuple().exponent >= place.as_tuple().exponent:
        return x
    return x.quantize(place, context=WIDE)


def plain(x):
    return "0" if not x else format(x.normalize(WIDE), "f") if abs(x.adjusted()) < 30 else str(x.normalize(WIDE))


def main():
    settings = [("fix", n) for n in range(10)] + [("sci", n) for n in range(1, 11)] + [("norm", None)]
    hand = [
        "3.333333333333333333333333333333333", "0", "0.5", "1.5", "2.5", "-0.5", "-1.5", "-2.5", "-3.5",
        "0.0005", "0.0015", "-0.0005", "-0.0015", "1.0005", "1.00050000000000000000000000000001",
        "1.0004999999999999999999999999999999", "9.9995", "9.9985", "-9.9995", "999.9995", "0.0004", "-0.0004",
        "1.23456", "-1.23456", "2.675", "1.005", "0.045", "0.055", "123456789012.5", "123456789013.5",
        "1e50", "-7.25e40", "6.02214076e23", "1.602176634e-19", "-2.5e-7", "9.9999999995", "99999999995",
        "9999999999.5", "10000000000.5", "0.1666666666666666666666666666666667", "3.141592653589793238462643383279503",
    ]
    rng = random.Random(56)
    cases = [{"value": v, "mode": m, "digits": n} for v in hand for m, n in settings]
    for _ in range(420):
        mode, digits = rng.choice(settings)
        length = rng.randint(1, 34)
        body = str(rng.randint(1, 9)) + "".join(rng.choice("0123456789") for _ in range(length - 1))
        if rng.random() < 0.5 and length > 1:
            body = body[:-1] + "5"
        cases.append({"value": rng.choice(["", "-"]) + body + "e" + str(rng.randint(-45, 12)), "mode": mode, "digits": digits})
    for case in cases:
        case["expected"] = plain(rounded(**case))
    text = "[\n" + ",\n".join(json.dumps(case) for case in cases) + "\n]\n"
    if "--check" in sys.argv:
        if FIXTURE.read_text(encoding="utf-8") != text:
            raise SystemExit("display_rounding.json is stale")
    else:
        FIXTURE.write_text(text, encoding="utf-8", newline="\n")
    print(len(cases), "cases")


if __name__ == "__main__":
    main()

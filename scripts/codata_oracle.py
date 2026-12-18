"""Offline comparison with NIST's 2022 CODATA release and independent SI calculations.

Optional direct verification: python scripts/codata_oracle.py --source allascii.txt
Source: https://physics.nist.gov/cuu/Constants/Table/allascii.txt
Relations and definitions: https://doi.org/10.1103/RevModPhys.97.025002 (Tables XXXIII, XXXVI and XXXVII)
The archived NIST bytes and the PCT archive are separate inputs. No network access.
"""

from __future__ import annotations

import argparse
from collections import Counter
from decimal import Decimal as D, ROUND_DOWN, ROUND_HALF_EVEN, getcontext, localcontext
from hashlib import sha256
from pathlib import Path


CATALOG = Path(__file__).resolve().parents[1] / "crates/pcalc-api/data/constants-2022.tsv"
SOURCE_SHA = "77fb90e66c40db3e6eb16630bc9c88e4c7c8beddbe5e71be406f2f26e3f67e67"
# Hash the normalized source fields in NIST order. Includes all printed zeros and ellipses.
FIELDS_SHA = "df8a15baf3481d6a7e650edd375c0d481a2d20fd0da2787a74175c2ee835e393"


def require(ok, context):
    if not ok:
        raise ValueError(f"CODATA 2022 mismatch in {context}")


def source_rows(path):
    raw = path.read_bytes()
    require(sha256(raw).hexdigest() == SOURCE_SHA, "original NIST source hash")
    lines = raw.decode("ascii").splitlines()
    return [(line[:60].strip(), line[60:85].replace(" ", ""), line[85:110].replace(" ", ""),
             line[110:].strip() or "1") for line in lines[11:]]


def pi_machin():
    """Machin's formula with a finite guard against a nonconvergent series."""
    def atan_reciprocal(n):
        term = D(1) / n
        total = term
        for i in range(1, getcontext().prec + 1):
            term /= -n * n
            updated = total + term / (2 * i + 1)
            if updated == total:
                return total
            total = updated
        raise ArithmeticError("atan series did not converge")

    return 16 * atan_reciprocal(5) - 4 * atan_reciprocal(239)


def wien(n):
    """Solve n(1-exp(-x)) = x for the positive root, excluding zero."""
    x = D(n)
    for _ in range(12):
        t = n * (-x).exp()
        x -= (n - t - x) / (t - 1)
    if not n - 1 < x < n or abs(n - n * (-x).exp() - x) > D(1).scaleb(2 - getcontext().prec):
        raise ArithmeticError("Wien root did not converge")
    return x


def derive():
    # SI definitions, independent of both the input table and the Rust library.
    h, e, k = D("6.62607015e-34"), D("1.602176634e-19"), D("1.380649e-23")
    na, c = D("6.02214076e23"), D(299792458)
    pi = pi_machin()
    hbar = h / (2 * pi)
    kj, rk = 2 * e / h, h / e**2
    kj90, rk90 = D("483597.9e9"), D("25812.807")
    # Use the cancelled expression for A90 to keep terminating digits exact.
    v90, ohm90, a90 = kj90 / kj, rk / rk90, kj90 * rk90 * e / 2
    values = {
        "atomic unit of action": hbar,
        "Boltzmann constant in eV/K": k / e,
        "Boltzmann constant in Hz/K": k / h,
        "Boltzmann constant in inverse meter per kelvin": k / (h * c),
        "conductance quantum": 2 / rk,
        "conventional value of ampere-90": a90,
        "conventional value of coulomb-90": a90,
        "conventional value of farad-90": 1 / ohm90,
        "conventional value of henry-90": ohm90,
        "conventional value of ohm-90": ohm90,
        "conventional value of volt-90": v90,
        "conventional value of watt-90": kj90**2 * rk90 * h / 4,
        "elementary charge over h-bar": e / hbar,
        "Faraday constant": na * e,
        "first radiation constant": 2 * pi * h * c**2,
        "first radiation constant for spectral radiance": 2 * h * c**2,
        "inverse of conductance quantum": rk / 2,
        "Josephson constant": kj,
        "mag. flux quantum": h / (2 * e),
        "molar gas constant": na * k,
        "molar Planck constant": na * h,
        "natural unit of action": hbar,
        "natural unit of action in eV s": hbar / e,
        "Planck constant in eV/Hz": h / e,
        "reduced Planck constant": hbar,
        "reduced Planck constant in eV s": hbar / e,
        "reduced Planck constant times c in MeV fm": hbar * c * 10**9 / e,
        "second radiation constant": h * c / k,
        "Stefan-Boltzmann constant": pi**2 * k**4 / (60 * hbar**3 * c**2),
        "von Klitzing constant": rk,
        "Wien frequency displacement law constant": wien(3) * k / h,
        "Wien wavelength displacement law constant": h * c / (wien(5) * k),
    }
    temperature = D("273.15")
    for label, p in [("100", 100000), ("101.325", 101325)]:
        suffix = f" (273.15 K, {label} kPa)"
        values["Loschmidt constant" + suffix] = p / (k * temperature)
        values["molar volume of ideal gas" + suffix] = na * k * temperature / p

    joules = {"electron volt": e, "hertz": h, "inverse meter": h * c,
              "joule": D(1), "kelvin": k, "kilogram": c**2}
    for source, energy in joules.items():
        for target, unit in joules.items():
            if source != target:
                values[f"{source}-{target} relationship"] = energy / unit
    return values


def checked_table(source=None, catalog=CATALOG):
    rows = [line.split("\t") for line in catalog.read_text(encoding="utf8").splitlines()]
    require(len(rows) == 355 and all(len(r) == 7 for r in rows), "table shape")
    fields = [(r[0], r[6], r[3], r[2]) for r in rows]
    if source is not None:
        require(fields == source_rows(source), "published names, values, uncertainties or units")
    normalized = "".join("\t".join(r) + "\n" for r in fields).encode("ascii")
    require(sha256(normalized).hexdigest() == FIELDS_SHA, "published fields")
    with localcontext() as context:
        context.rounding = ROUND_HALF_EVEN
        context.prec = 84
        first = derive()
        context.prec = 120
        second = derive()
        require(len(first) == 66 and first.keys() <= {r[0] for r in rows}, "formula coverage")
        context.prec = 34
        for name, value, unit, uncertainty, symbol, category, reference in rows:
            ellipsis = "..." in reference
            if not ellipsis:
                require(value == reference, name + " printed digits")
            if ellipsis or name in first:
                require(uncertainty == "(exact)" and name in first, name + " defining relation")
                # At both working precisions, require the same nearest decimal and exactness.
                require(+first[name] == +second[name] == D(value), name + " decimal rounding")
                require((first[name] == D(value)) == (second[name] == D(value)), name + " precision")
                if ellipsis:
                    printed = D(reference.replace("...", ""))
                    quantum = D(1).scaleb(printed.as_tuple().exponent)
                    require(second[name].quantize(quantum, rounding=ROUND_DOWN) == printed,
                            name + " printed prefix")
            status = "measured" if uncertainty != "(exact)" else (
                "rounded" if ellipsis and second[name] != D(value) else "exact")
            yield [name, value, unit, uncertainty, symbol, category, reference, status]


def verify(bridge=None, source=None):
    expected = list(checked_table(source))
    counts = Counter(row[-1] for row in expected)
    require(counts == {"exact": 29, "rounded": 52, "measured": 274}, "value status counts")
    if bridge is not None:
        response = bridge.call("database.lookup", {"library": "constants"})["result"]
        require(response["columns"] == ["name", "value", "unit", "uncertainty", "symbol", "category",
                                        "reference", "valueStatus"], "response columns")
        require(response["rows"] == expected, "packed database rows and precision flags")
        for name, value, unit, uncertainty, _, _, ref, status in expected:
            metadata = {
                "name": name, "value": value, "reference": ref, "constantsEdition": "NIST-CODATA-2022",
                "unit": "m/s" if name == "speed of light in vacuum" else unit,
                "definitionExact": status != "measured",
                "standardUncertainty": uncertainty if status == "measured" else "0",
                "exactness": "exact" if status == "exact" else "approximate",
                "errorEstimate": None, "rigorousBound": None,
            }
            for op, req in [("database.lookup", {"library": "constants", "key": name}),
                            ("calc.worksheet", {"action": "constant", "key": name})]:
                result = bridge.call(op, req)["result"]
                for key, expected_value in metadata.items():
                    require(result[key] == expected_value, f"{name} {op} {key}")
    mode = " and 710 named native lookups" if bridge else ""
    print("CODATA 2022 OK: 355 records, 66 defining relations (including 62 ellipses), "
          "29 exact decimals, 52 rounded decimals, 274 measured" + mode + ".")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, help="Pinned NIST 2022 allascii.txt for field comparison")
    verify(source=parser.parse_args().source)

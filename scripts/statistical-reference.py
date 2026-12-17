"""Form independent high-precision statistics and preregister comparison rules.

No production functions are imported. Preserve source decimals separately from
the exact binary64 values that cross the calculator's statistics boundary.
"""
from collections import Counter, defaultdict
from decimal import Decimal as D, getcontext
from hashlib import sha256
from pathlib import Path
import json
import sys

getcontext().prec = 82
REFERENCE = Path(__file__).with_name("fixtures") / "statistical-references.json"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return sha256(data).hexdigest()


def mean(x):
    return sum(x) / len(x)


def sse(x, at):
    return sum((v - at) ** 2 for v in x)


def describe(obs):
    y = [row[0] for row in obs]
    avg = mean(y)
    ss = sse(y, avg)
    return {"n": D(len(y)), "mean": avg, "sampleStd": (ss / (len(y) - 1)).sqrt(),
            "populationStd": (ss / len(y)).sqrt()}


def one_way(obs):
    # Independent decomposition by the definition of corrected sums of squares.
    groups = defaultdict(list)
    for group, value in obs:
        groups[group].append(value)
    grand = mean([y for _, y in obs])
    within = sum(sse(group, mean(group)) for group in groups.values())
    between = sum(len(group) * (mean(group) - grand) ** 2 for group in groups.values())
    a, b = D(len(groups) - 1), D(len(obs) - len(groups))
    return {"rows.0.df": a, "rows.1.df": b, "rows.0.ss": between, "rows.1.ss": within,
            "rows.0.ms": between / a, "rows.1.ms": within / b,
            "statistic": between * b / (within * a)}


def polynomial(obs, degree):
    # Solve the tiny normal system in high precision. The production fit uses
    # a different algorithm. The two StRD files place y before x.
    y, x = zip(*obs)
    n = degree + 1
    def power(xi, j):
        return D(1) if j == 0 else xi ** j
    matrix = []
    for i in range(n):
        line = [sum(power(xi, i + j) for xi in x) for j in range(n)]
        line.append(sum(yi * power(xi, i) for yi, xi in obs))
        matrix.append(line)
    for k in range(n):
        best = max(range(k, n), key=lambda i: abs(matrix[i][k]))
        matrix[k], matrix[best] = matrix[best], matrix[k]
        pivot = matrix[k][k]
        matrix[k] = [v / pivot for v in matrix[k]]
        for i in range(n):
            if i != k:
                factor = matrix[i][k]
                matrix[i] = [v - factor * u for v, u in zip(matrix[i], matrix[k])]
    coeff = [row[-1] for row in matrix]
    ss = sum((yi - sum(c * power(xi, j) for j, c in enumerate(coeff))) ** 2 for yi, xi in obs)
    result = {"mse": ss / (len(y) - n), "rSquared": D(1) - ss / sse(y, mean(y))}
    result.update({f"coefficients.{i}": c for i, c in enumerate(reversed(coeff))})
    return result


def observations(name, ref):
    if "rule" in ref:
        base, n = ref["rule"]["base"], ref["rule"]["count"]
        def group(t):
            return [0] + [-1, 1] * ((t - 1) // 2)
        return [(D(a), D(base) + D(4 + diff + local) / 10)
                for a, diff in enumerate(group(9), 1) for local in group(n)]
    values = ref["obs"]
    if name.startswith("NumAcc"):
        values = values[:1] + values[1:] * ((ref["n"] - 1) // 2)
    elif name != "PiDigits":
        values = values.split("|")
    return [tuple(D(v) for v in row.split()) for row in values]


def manifest(decimal=False):
    catalog = json.loads(REFERENCE.read_text(encoding="utf-8"))
    # An analytical analogue. The missing source file is not counted as
    # retrieved or checked against a published table.
    catalog["balanced-9x201"] = {
        "n": 1809, "rule": {"base": 1, "count": 201}, "url": "", "seen": 0, "cert": {},
    }
    plans = []
    for name, ref in sorted(catalog.items()):
        obs = observations(name, ref)
        require(len(obs) == ref["n"], name + " incorrect length")
        projection = [tuple(D.from_float(float(v)) for v in row) for row in obs]
        if len(obs[0]) == 1:
            op, oracle = "calc.stats", describe
            def request(rows):
                return {"action": "summary", "values": [float(row[0]) for row in rows]}
        elif name in ("Pontius", "Norris"):
            op = "stats.regression"
            def oracle(rows, degree=2 if name == "Pontius" else 1):
                return polynomial(rows, degree)
            def request(rows, model="quadratic" if name == "Pontius" else "linearAxB"):
                return {"model": model, "x": [float(x) for _, x in rows], "y": [float(y) for y, _ in rows]}
        else:
            op, oracle = "stats.inference", one_way
            def request(rows):
                return {"kind": "anova1", "values": [float(y) for _, y in rows], "factorA": [int(k) for k, _ in rows]}
        if decimal and op == "stats.regression":
            continue
        original = oracle(obs)
        rounded = oracle(projection)
        for field, printed in ref["cert"].items():
            reference = D(printed)
            require(abs(original[field] - reference) <= abs(reference) * D("5e-14"),
                    f"{name} source mismatch for {field}: {original[field]} versus {reference}")
        status = "full" if ref["seen"] == len(obs) else "pattern" if ref["seen"] else "analytical"
        # Target 10 significant digits where conditioning permits. Allow one
        # fewer on the quadratic fit to match the original sprint contract.
        digits = 9 if name == "Pontius" else 10
        variants = [("source-order", request(obs)), ("reversed", request(obs[::-1]))]
        if op == "calc.stats":
            counts = Counter(row[0] for row in obs)
            variants.append(("compressed", {"action": "summary", "values": list(map(float, counts)),
                                             "frequency": list(counts.values())}))
        for order, req in variants:
            if order == "reversed" and name in ("SmLs09", "PiDigits"):
                continue
            if decimal:
                # Keep the user's decimal tokens, including source order. Derive
                # no decimal strings from an intervening binary representation.
                rows = obs if order == "source-order" else obs[::-1]
                if order == "compressed":
                    rows = [(x,) for x in counts]
                del req["values"]
                req["decimalValues"] = [str(row[-1]) for row in rows]
            expected_error = None
            if name == "SmLs09":
                expected_error = "request_too_large"
            if name == "PiDigits" and order != "compressed":
                expected_error = "domain_error"
            targets = {}
            for field in original:
                strict = field == "n" or field.endswith(".df")
                source_digits = {"NumAcc1": 13, "NumAcc4": 8}.get(name, digits)
                targets[field] = {
                    "decimal": str(original[field]), "projected": str(rounded[field]),
                    "published": ref["cert"].get(field),
                    "relative": "0" if strict else "1e-" + str(source_digits),
                    "arithmeticRelative": "0" if strict else "1e-" + str(digits),
                }
            plans.append({"id": name + "/" + order, "op": op, "req": req, "error": expected_error,
                          "source": ref["url"], "coverage": status, "sourceRowsSeen": ref["seen"],
                          "count": len(obs), "fields": targets})
    return plans


def number(root, path):
    for name in path.split("."):
        root = root[int(name)] if name.isdigit() else root[name]
    require(isinstance(root, (int, float)) and not isinstance(root, bool), path + " is not numeric")
    val = D.from_float(root) if isinstance(root, float) else D(root)
    require(val.is_finite(), path + " is not finite")
    return val


def relative(actual, reference):
    return abs((actual - reference) / reference) if reference else abs(actual)


def judge(plan, record):
    if (record.get("parity") is not True
            or not record.get("nativeSha256")
            or record["nativeSha256"] != record.get("wasmSha256")):
        return {"status": "engine_mismatch"}
    response = record["native"]
    if plan["error"]:
        ok = (response.get("ok") == "false" and response.get("error", {}).get("code") == plan["error"]
              and "result" not in response)
        return {"status": "refused_as_expected" if ok else "wrong_limit", "expectedError": plan["error"]}
    if response.get("ok") != "true" or "error" in response:
        return {"status": "unexpected_refusal", "error": response.get("error", {}).get("code")}
    centered = "decimalValues" in plan["req"]
    if centered:
        result = response["result"]
        if (result.get("arithmeticTier") != "mixed" or result.get("exactness") != "approximate"
                or result.get("inputTreatment") != "decimal34_centered"):
            return {"status": "missing_precision_context"}
    results = {}
    for field, ref in plan["fields"].items():
        obs = number(response["result"], field)
        error = relative(obs, D(ref["decimal"]))
        residual = relative(obs, D(ref["decimal" if centered else "projected"]))
        source_ok = error <= D(ref["relative"])
        arithmetic_ok = residual <= D(ref["arithmeticRelative"])
        results[field] = {"observed": str(obs), "reference": ref, "relativeError": str(error),
                          "arithmeticError": str(residual), "sourcePass": source_ok,
                          "arithmeticPass": arithmetic_ok}
    status = "meets_target"
    if not all(r["sourcePass"] for r in results.values()):
        status = "source_failure" if centered else "input_resolution"
    if not all(r["arithmeticPass"] for r in results.values()):
        status = "arithmetic_failure"
    return {"status": status, "results": results}


def score(plans, records):
    require([p["id"] for p in plans] == [r.get("id") for r in records], "Missing or reordered observations")
    rows = [{"id": p["id"], "coverage": p["coverage"], "source": p["source"],
             "sourceRowsSeen": p["sourceRowsSeen"], "count": p["count"], **judge(p, obs)}
            for p, obs in zip(plans, records)]
    counts = dict(sorted(Counter(r["status"] for r in rows).items()))
    return {"cases": rows, "counts": counts,
            "arithmeticPass": set(counts) <= {"refused_as_expected", "meets_target", "input_resolution"},
            "allTargets": set(counts) <= {"refused_as_expected", "meets_target"}}


def self_test(plans):
    # Mutate one dimension at a time. A plausible number in the wrong
    # envelope, an unrelated refusal or a byte mismatch must not pass.
    good = next(p for p in plans if p["id"] == "NumAcc1/source-order")
    refused = next(p for p in plans if p["id"] == "SmLs09/source-order")
    result = {k: float(v["decimal"]) for k, v in good["fields"].items()}
    record = {"id": good["id"], "parity": True, "nativeSha256": "a", "wasmSha256": "a",
              "native": {"ok": "true", "result": result}}
    require(score([good], [record])["allTargets"], "Known good comparison")
    for key, value in [("parity", False), ("wasmSha256", "b"), ("native", {"ok": "false"}),
                       ("native", {"ok": "true", "error": {}, "result": result})]:
        require(not score([good], [{**record, key: value}])["arithmeticPass"], "Accepted " + key)
    for key in result:
        result[key] += 1
        require(not score([good], [record])["arithmeticPass"], "Accepted incorrect " + key)
        result[key] = float(good["fields"][key]["decimal"])
    rejected = {"ok": "false", "error": {"code": refused["error"]}}
    require(judge(refused, {**record, "native": rejected})["status"] == "refused_as_expected", "Refusal")
    for bad in ({"ok": "false", "error": {"code": "unknown_op"}}, {**rejected, "result": {}}):
        require(judge(refused, {**record, "native": bad})["status"] == "wrong_limit", "Wrong refusal")
    for bad in ([], [record, record], [{**record, "id": "unrelated"}]):
        try:
            score([good], bad)
        except ValueError:
            continue
        raise AssertionError("Accepted missing, extra or unexpected evidence")
    print("Statistics judge self-test OK")


if __name__ == "__main__":
    register = manifest(decimal="--decimal" in sys.argv)
    args = [v for v in sys.argv[1:] if v != "--decimal"]
    payload = json.dumps(register, separators=(",", ":")).encode("ascii")
    if args == ["plan"]:
        print(json.dumps({"sha256": digest(payload), "catalogSha256": digest(REFERENCE.read_bytes()),
                          "cases": register}, separators=(",", ":")))
    elif args == ["judge"]:
        evidence = json.load(sys.stdin)
        require(evidence["sha256"] == digest(payload), "The preregistered plan changed")
        print(json.dumps(score(register, evidence["records"]), separators=(",", ":")))
    elif args == ["self-test"] and "--decimal" not in sys.argv:
        self_test(register)
    else:
        raise SystemExit("Use plan, judge or self-test")

"""Independent Stage C reference values. Requires mpmath 1.3 and Python 3.10+.

python math-stress-oracle.py cases emits portable requests. The judge subcommand
reads actual wire envelopes on stdin and measures errors at 80-digit precision.
"""

import calendar
import json
import math
import sys
from datetime import date
from decimal import Decimal, localcontext
from itertools import permutations
from statistics import correlation

import mpmath as mp

sys.dont_write_bytecode = True
mp.mp.dps = 80
cases = []


def encode(value):
    if isinstance(value, mp.mpf):
        return mp.nstr(value, 75)
    raise TypeError(type(value))


def add(id_, equation, op, req, checks, *, rel=0, absolute=0):
    cases.append(
        dict(id=id_, equation=equation, op=op, req=req, checks=checks, rtol=str(rel), atol=str(absolute))
    )


def everyday():
    def worksheet(source, request, checks, display, op="calc.worksheet", absolute=0):
        add("everyday-"+str(len(cases)),source,op,request,checks,absolute=absolute)
        cases[-1]["worksheetDisplay"]=display
    for expr,expected in [
        ("2*25.4[cm]→[in]+1","21"),("6/2⁄3","9"),("-2^2",-4),("(-2)^2",4),("2^3^2",512),("6/2(1+2)",1),("6/2sin(30)",6),
        ("3*5 nCr 2",30),("2^3!",64),("3>2 And 5<6",1),("1 Or 0 And 0",1),
        ("12 and 10",8),("1 Xor 1",0),("17 intdiv 7 + 1",3),("17 rmdr 7",3),
        ("100/2*10^2",5000),("100/2E2","0.5")]:
        add("priority-"+str(len(cases)), expr, "calc.scientific.eval",dict(expression=expr,angleUnit="deg"),dict(value=str(expected)))
    worksheet("Factor(360)",dict(action="factor",value=360),{"factors":[[2,3],[3,2],[5,1]]},"2^3 × 3^2 × 5")
    n=61226001
    factors=[]
    for p in range(2,math.isqrt(n)+1):
        if n%p: continue
        e=0
        while n%p==0: n//=p; e+=1
        factors.append([p,e])
    if n>1: factors.append([n,1])
    worksheet("Factor(61226001)",dict(action="factor",value=61226001),{"factors":factors}," × ".join(str(p)+(f"^{e}" if e>1 else "") for p,e in factors))
    worksheet("15/60▶Simp",dict(action="simplify",numerator=15,denominator=60),dict(divisor=3,numerator=5,denominator=20),"5/20")
    worksheet("5/20▶Simp",dict(action="simplify",numerator=5,denominator=20),dict(divisor=5,numerator=1,denominator=4),"1/4")
    worksheet("15/60▶Simp5",dict(action="simplify",numerator=15,denominator=60,divisor=5),dict(divisor=5,numerator=3,denominator=12),"3/12")
    worksheet("Seq(x^2,x,-2,2,1)",dict(action="seq",expression="x^2",variable="x",start="-2",end="2",step="1"),{"values":[4,1,0,1,4]},"{4, 1, 0, 1, 4}")
    for source,action,values,rhs,expected in [
        ("{1,2,3}+{4,5,6}","add",[1,2,3],[4,5,6],[5,7,9]),("{6,12}/3","divide",[6,12],"3",[2,4]),
        ("Cuml({1,3,-2})","cuml",[1,3,-2],None,[1,4,2]),("Percent({1,3})","percent",[1,3],None,[25,75]),("ΔList({2,5,4})","delta",[2,5,4],None,[3,-1])]:
        req=dict(action="list",operation=action,values=list(map(str,values)),operand=list(map(str,rhs)) if isinstance(rhs,list) else rhs)
        worksheet(source,req,{"values":expected},"{"+", ".join(map(str,expected))+"}")
    # The expression is entered intact in the LCD. The native/WASM request
    # checks its final arithmetic step with Python-derived intermediate values.
    numbers = [2, 4, 8]
    squares = [i*i for i in range(1, 6)]
    differences = [b-a for a,b in zip(squares, squares[1:])]
    totals = [sum(differences[:i]) for i in range(1,len(differences)+1)]
    for key, source, operation, left, right, expected, setup in [
        ("left-multiply", "2*List1", "multiply", [2]*3, numbers, [2*v for v in numbers], ["{2,4,8}→List1"]),
        ("left-subtract", "10−List26", "subtract", [10]*3, numbers, [10-v for v in numbers], ["{2,4,8}→List26"]),
        ("left-divide", "16÷{2,4,8}", "divide", [16]*3, numbers, [16//v for v in numbers], []),
        ("precedence", "22-2*{2,4,8}+1", "add", [22-2*v for v in numbers], 1, [23-2*v for v in numbers], []),
        ("associativity", "32/{2,4,8}/2", "divide", [32//v for v in numbers], 2, [32//v//2 for v in numbers], []),
        ("group", "(3+2)*({2,4,8}-1)", "multiply", [5]*3, [v-1 for v in numbers], [5*(v-1) for v in numbers], []),
        ("commands", "Cuml(ΔList(Seq(x^2,x,1,5)))", "cuml", differences, None, totals, []),
        ("combine", "Seq(x^2,x,1,3)+Cuml({1,1,1})", "add", squares[:3], [1,2,3], [n+i for i,n in enumerate(squares[:3],1)], []),
        ("unary", "-(Cuml({1,1,1})-2)", "subtract", [0]*3, [-1,0,1], [1,0,-1], []),
        ("literal-exponent", "2E-3*{2,4,8}", "multiply", ["0.002"]*3, numbers, [Decimal("0.002")*v for v in numbers], []),
        ("scalar-ans", "(Ans-1)*List1", "multiply", [3]*3, numbers, [3*v for v in numbers], ["{2,4,8}→List1","4"]),
    ]:
        rhs = list(map(str,right)) if isinstance(right,list) else None if right is None else str(right)
        req = dict(action="list",operation=operation,values=list(map(str,left)),operand=rhs)
        expected = list(map(str,expected))
        worksheet(source, req, {"values":expected}, "{"+", ".join(expected)+"}")
        cases[-1].update(id="list-expression-"+key,worksheetSetup=setup)
    seed=(1664525*1+1013904223)%(2**32)
    num=Decimal(seed)/Decimal(2**32)
    worksheet("Ran#(1)",dict(action="random",seed=1),{"value":str(num),"seed":seed},str(num),absolute="1e-27")
    pool=[1,3,6,7];sample=[];seed=1
    for _ in range(3):
        seed=(1664525*seed+1013904223)%(2**32)
        i=seed%len(pool);sample.append(pool[i]);pool[i]=pool[-1];pool.pop()
    worksheet("RanSamp#({1,3,6,7},3,1,1)",dict(action="sample",seed=1,values=["1","3","6","7"],count=3,replacement=False),
              {"values":sample,"seed":seed},"{"+", ".join(map(str,sample))+"}")
    worksheet("secondDerivative(x^3,2)",dict(action="secondDerivative",expression="x^3",x0=2,angleUnit="deg"),{"value":12},"12","calc.calculus","1e-7")
    worksheet("SolveN(t^2-5t-6,t)",dict(action="solveN",expression="x^2-5x-6"),{"values":[-1,6]},[-1,6],"calc.equation","1e-29")
    for expr,lo,hi,roots in [("(exp(x)-exp(0.123456))*(exp(x)-exp(0.123457))",0,1,[0.123456,0.123457]),("x^2-5*x-6",-3,8,[-1,6]),("(x-0.3)^2",-1,1,[0.3]),("1/(x-0.3)",-1,1,[]),("(x-1)*(x-1.0001)*(x-2)^2",0,3,[1,1.0001,2])]:
        worksheet(f"SolveN({expr},{lo},{hi})",dict(action="solveN",expression=expr,a=lo,b=hi,angleUnit="deg"),{"values":roots},roots,"calc.equation","1e-8")


def database():
    # The IUPAC 2021 atomic-weight table and NIST 2022 recommended constants.
    # Products of SI defining constants retain all significant digits.
    gas = Decimal("6.02214076e23") * Decimal("1.380649e-23")
    faraday = Decimal("6.02214076e23") * Decimal("1.602176634e-19")
    for key, name, mass, reference in [
        ("Au", "Gold", "196.966570", "196.966570(4)"),
        ("Zr", "Zirconium", "91.224", "91.224(2)"),
        ("51", "Antimony", "121.760", "121.760(1)"),
        ("Rg", "Roentgenium", "282", "[282]"),
    ]:
        add("database-" + key, name + " (2021)", "database.lookup",
            {"library": "elements", "key": key}, {"rows.0.3": mass, "rows.0.4": reference})
        cases[-1].update(display=reference, name=name)
    for name, value, unit in [
        ("speed of light in vacuum", "299792458", "m s^-1"),
        ("molar gas constant", str(gas.normalize()), "J mol^-1 K^-1"),
        ("Faraday constant", str(faraday.normalize()), "C mol^-1"),
        ("Bohr magneton", "9.2740100657e-24", "J T^-1"),
    ]:
        add("database-" + name.replace(" ", "-"), name + " (2022)", "database.lookup",
            {"library": "constants", "key": name}, {"rows.0.1": value, "rows.0.2": unit})
        cases[-1].update(display=value + " " + unit, name=name)


def science():
    op = "calc.scientific.eval"
    with localcontext() as ctx:
        ctx.prec = 34
        cancel = str(Decimal("1e30") + 1 - Decimal("1e30"))
        factorial = str(+Decimal(math.factorial(50)))
    for id_, expr, answer in [
        ("cancel", "1e30+1-1e30", cancel),
        ("surd", "(sqrt(2)+1)/(2sqrt(2))", (2 + mp.sqrt(2)) / 4),
        ("log-base", "log(625,5)", 4),
        ("ln", "ln(17)", mp.log(17)),
        ("exp", "e^1.75", mp.exp(mp.mpf("1.75"))),
        ("factorial", "50!", factorial),
        ("combinations", "nCr(52,5)", math.comb(52, 5)),
        ("permutations", "nPr(20,5)", math.perm(20, 5)),
        ("large", "10^300", "1e300"),
        ("tiny", "10^-300", "1e-300"),
    ]:
        checks = {"value": answer}
        if id_ == "surd":
            checks["exact"] = "1/2+sqrt(2)/4"
        add(
            "calc-" + id_,
            expr,
            op,
            {"expression": expr},
            checks,
            rel="3e-33" if id_ in ("surd", "ln", "exp") else 0,
        )
    for unit, factor in [("deg", mp.pi / 180), ("grad", mp.pi / 200), ("rad", 1)]:
        x = mp.mpf("0.375")
        for name in ("sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh"):
            fn = getattr(mp, name)
            y = (
                fn(x * factor)
                if name in ("sin", "cos", "tan")
                else (fn(x) / factor if name in ("asin", "acos", "atan") else fn(x))
            )
            expr = f"{name}({x})"
            add(
                f"{name}-{unit}",
                f"{expr} [{unit}]",
                op,
                dict(expression=expr, angleUnit=unit),
                {"value": y},
                rel="3e-33",
            )
    for expr, code in [("1/0", "divide_by_zero"), ("log(-1)", "domain_error"), ("asin(2)", "domain_error")]:
        add("guard-" + expr, expr, op, dict(expression=expr), {"$error": code})
    for fmt, expr, expected in [
        ("exact", "sqrt(8)/2", "sqrt(2)"),
        ("decimal", "7/4", "1.75"),
        ("improper", "7/4", "7/4"),
        ("mixed", "-7/4", "-1 3/4"),
        ("engineering", "12345", "12.345e3"),
        ("scientific", "12345", "1.2345e4"),
        ("sexagesimal", "-12.5125", "−12° 30′ 45″"),
    ]:
        add(
            "format-" + fmt,
            f"{fmt}({expr})",
            "calc.scientific.format",
            dict(value=dict(expression=expr), representation=fmt),
            {"linearText": expected},
        )
    bindings = {chr(65 + i): str(i + 1) for i in range(26)}
    bindings["Ans"] = "100"
    for i in range(26):
        name = chr(65 + i)
        add(
            "variable-" + name,
            f"{name} + Ans, {name}={i + 1}, Ans=100",
            "calc.scientific.document",
            dict(
                version=1,
                bindings=bindings,
                root=dict(
                    kind="binary",
                    op="+",
                    left=dict(kind="symbol", id=name),
                    right=dict(kind="symbol", id="Ans"),
                ),
            ),
            {"value": i + 101},
        )
    op = "calc.complex"
    for expr, expected in [("(3+4i)/(1-2i)", "-1+2i"), ("e^(i*pi)+1", "0"), ("sqrt(-9)", "3i")]:
        add(
            "complex-expression-" + expr,
            expr,
            "calc.complex.eval",
            dict(expression=expr),
            dict(value=expected),
        )
    add(
        "complex-div", "(3+4i)/(1−2i)", op, dict(action="div", a=["3", "4"], b=["1", "-2"]), dict(re=-1, im=2)
    )
    for id_, x, y, re, im in [
        ("euler", [mp.e, 0], [0, mp.pi], -1, 0),
        ("sqrt", [-9, 0], [mp.mpf("0.5"), 0], 0, 3),
    ]:
        vals = lambda z: [mp.nstr(n, 34) for n in z]
        add(
            "complex-" + id_,
            "exp(iπ)" if id_ == "euler" else "√(−9)",
            op,
            dict(action="pow", a=vals(x), b=vals(y)),
            dict(re=re, im=im),
            absolute="3e-32",
        )
    add(
        "complex-polar",
        "(−3,4) to polar radians",
        op,
        dict(action="toPolar", a=["-3", "4"], angleUnit="rad"),
        dict(r=5, theta=mp.atan2(4, -3)),
        rel="2e-33",
    )
    add(
        "complex-rect",
        "2 ∠ 135° to rectangular",
        op,
        dict(action="polar", a=["2", "135"], angleUnit="deg"),
        dict(re=-mp.sqrt(2), im=mp.sqrt(2)),
        rel="2e-33",
    )


def calculus_graph():
    for id_, action, expr, params, expected in [
        ("sin-int", "integral", "sin(x)", dict(a=0, b=math.pi), 2),
        ("exp-int", "integral", "x^3*exp(x)", dict(a=0, b=1), 6 - 2 * mp.e),
        ("atan-int", "integral", "1/(1+x^2)", dict(a=-1, b=1), mp.pi / 2),
        ("power-derivative", "derivative", "x^x", dict(x0=2), 4 * (1 + mp.log(2))),
        ("log-derivative", "derivative", "ln(sin(x))", dict(x0=math.pi / 4), 1),
        ("square-sum", "sum", "k^2", dict(start=1, end=100), sum(k * k for k in range(1, 101))),
        ("factorial-product", "product", "k", dict(start=1, end=10), math.factorial(10)),
    ]:
        add(
            id_,
            f"{action}({expr}, {list(params.values())})",
            "calc.calculus",
            dict(action=action, expression=expr, angleUnit="rad", **params),
            dict(value=expected),
            absolute="2e-10" if action in ("derivative", "integral") else 0,
        )
    window = dict(xMin=-3, xMax=3, yMin=-6, yMax=6)
    for name, n, c in [("cubic", 2, mp.mpf("0.3")), ("unit-cubic", 1, 0)]:
        expr = "x^3-2x-0.3" if c else "x^3-x"
        funcs = [dict(id="y1", expression=expr), dict(id="y2", expression="0.25x-0.3")]
        req = dict(functions=funcs, selectedId="y1", window=window, angleUnit="rad")
        f = lambda x: x**3 - n * x - c
        t = mp.sqrt(mp.mpf(n) / 3)
        roots = sorted(mp.polyroots([1, 0, -n, -c]))
        solve = [
            ("root", {}, dict(points=[[x, 0] for x in roots])),
            ("maximum", {}, dict(points=[[-t, f(-t)]])),
            ("minimum", {}, dict(points=[[t, f(t)]])),
            ("yIntercept", {}, dict(points=[[0, -c]])),
            ("yCal", dict(input=2), dict(points=[[2, f(2)]])),
            ("xCal", dict(input=-float(c)), dict(points=[[x, -c] for x in [-mp.sqrt(n), 0, mp.sqrt(n)]])),
        ]
        if c:
            solve.extend(
                [
                    ("intersection", dict(otherId="y2"), dict(points=[[x, f(x)] for x in [-1.5, 0, 1.5]])),
                    ("areaBetween", dict(otherId="y2", bounds=[-1.5, 0]), dict(integral=81 / 64)),
                ]
            )
        else:
            solve.append(("integral", dict(bounds=[-1, 0]), dict(integral=0.25)))
        for action, extra, checks in solve:
            add(
                name + "-" + action,
                f"{action} {expr} {extra}",
                "graph.solve",
                dict(**req, action=action, **extra),
                checks,
                absolute="3e-7" if action in ("maximum", "minimum") else "2e-12",
            )
        add(
            name + "-table",
            f"Table of {expr} over −2…2",
            "graph.table",
            dict(functions=funcs[:1], xStart=-2, xStep=1, count=5),
            {f"rows.{i}.values.0": f(i - 2) for i in range(5)},
            absolute="2e-15",
        )
    for expr, poles in [("1/(x-1)", [1]), ("tan(x)", [-math.pi / 2, math.pi / 2])]:
        add(
            "pole-" + expr,
            f"Segments of {expr} across {poles}",
            "graph.sample",
            dict(**window, functions=[dict(id="f", expression=expr)], pixelWidth=371, angleUnit="rad"),
            {"$segmentCrossings": [0] * len(poles), "$branches": len(poles) + 1},
        )
        cases[-1]["poles"] = poles
    for kind, coeff, feat in [
        (
            "ellipse",
            [9, 0, 25, 0, 0, -225],
            {
                "$foci": [[-4, 0], [4, 0]],
                "features.eccentricity": 0.8,
                "$vertices": [[-5, 0], [0, -3], [0, 3], [5, 0]],
                "features.center": [0, 0],
            },
        ),
        (
            "hyperbola",
            [16, 0, -9, 0, 0, -144],
            {
                "$foci": [[-5, 0], [5, 0]],
                "$asymptoteSlopes": [-4 / 3, 4 / 3],
                "$vertices": [[-3, 0], [3, 0]],
                "features.eccentricity": mp.mpf(5) / 3,
                "features.center": [0, 0],
            },
        ),
        (
            "parabola",
            [0, 0, 1, -8, 0, 0],
            {"$foci": [[2, 0]], "$directrixX": -2, "$vertices": [[0, 0]], "features.eccentricity": 1},
        ),
        (
            "circle",
            [1, 0, 1, -4, 6, -12],
            {"features.center": [2, -3], "features.eccentricity": 0, "$vertexRadius": 5},
        ),
    ]:
        add(
            "conic-" + kind,
            f"{kind}, [A,B,C,D,E,F]={coeff}",
            "graph.conic.analyze",
            dict(coefficients=coeff, model="general", pixelWidth=64, window=window),
            dict(kind=kind, **feat),
            absolute="4e-14",
        )
    for expr, xexpr, radius, coord in [
        ("sin(t)", "cos(t)", None, lambda t: (mp.cos(t), mp.sin(t))),
        ("sin(3t)", "sin(2t)", None, lambda t: (mp.sin(2 * t), mp.sin(3 * t))),
        ("2cos(3t)", None, lambda t: 2 * mp.cos(3 * t), None),
        ("1+cos(t)", None, lambda t: 1 + mp.cos(t), None),
    ]:
        polar = xexpr is None
        fn = dict(id="f", expression=expr)
        if not polar:
            fn["xExpression"] = xexpr
        req = dict(
            functions=[fn],
            plotType="polar" if polar else "parametric",
            angleUnit="rad",
            parameterStart=0,
            parameterStep=math.pi / 8,
            count=17,
        )
        checks = {}
        for i in range(req["count"]):
            t = i * mp.pi / 8
            x, y = (radius(t) * mp.cos(t), radius(t) * mp.sin(t)) if polar else coord(t)
            checks[f"rows.{i}.values.0.xCoordinate"] = x
            checks[f"rows.{i}.values.0.y"] = y
        add(
            "projected-" + expr,
            f"{req['plotType']} ({xexpr or 'r'}, {expr}) at t=kπ/8",
            "graph.projectedTable",
            req,
            checks,
            absolute="8e-15",
        )
        samples = []
        for i in range(65):
            t = i * mp.pi / 32
            samples.append((radius(t) * mp.cos(t), radius(t) * mp.sin(t)) if polar else coord(t))
        add(
            "draw-" + expr,
            f"Draw {req['plotType']} ({xexpr or 'r'}, {expr}), t=0…2π",
            "graph.sample",
            dict(
                **window,
                functions=[fn],
                plotType=req["plotType"],
                pixelWidth=640,
                parameterMin=0,
                parameterMax=math.tau,
                angleUnit="rad",
            ),
            {"$curveSamples": samples},
            absolute="1e-14",
        )
    for i in range(5):
        add(
            f"dyna-{i}",
            f"y=A sin(x), A={i - 2}, x=π/2",
            "graph.dynamic.frame",
            dict(
                functions=[dict(id="f", expression="A*sin(x)")],
                frameIndex=i,
                parameter=dict(id="A", start=-2, end=2, step=1),
                pixelWidth=64,
                window=dict(xMin=0, xMax=math.pi, yMin=-3, yMax=3),
                angleUnit="rad",
            ),
            {"parameterValue": i - 2, "$dynaPeak": i - 2},
            absolute="2e-15",
        )


def algebra():
    for n in range(2, 5):
        # Strictly diagonally dominant, including nonzero off-diagonal entries.
        a = mp.matrix([[n + 2 if i == j else (i + j) % 3 - 1 for j in range(n)] for i in range(n)])
        b = mp.matrix([[i * n + j + 1 for j in range(n)] for i in range(n)])
        eye = mp.eye(n)

        def matrix(m):
            return [[mp.nstr(m[i, j], 75) for j in range(n)] for i in range(n)]

        req = dict(a=matrix(a))
        for action, expected in [
            ("det", mp.det(a)),
            ("inverse", matrix(a**-1)),
            ("transpose", matrix(a.T)),
            ("add", matrix(a + b)),
            ("mul", matrix(a * b)),
            ("rref", matrix(eye)),
        ]:
            args = dict(**req, action=action)
            if action in ("add", "mul"):
                args["b"] = matrix(b)
            checks = dict(value=expected)
            if action == "inverse":
                checks["$identityResidual"] = 0
            add(f"matrix-{n}-{action}", f"{action}({n}×{n})", "calc.matrix", args, checks, absolute="2e-32")
        x = mp.matrix([(-1) ** i * (i + 1) for i in range(n)])
        rhs = list(a * x)
        add(
            f"linear-{n}",
            f"{n}×{n} linear system; b={list(map(int, rhs))}",
            "calc.equation",
            dict(action="linear", matrix=matrix(a), rhs=[str(int(v)) for v in rhs]),
            {"values": list(map(int, x))},
        )
    for name, op, req, checks in [
        (
            "singular inverse",
            "calc.matrix",
            dict(action="inverse", a=[["1", "2"], ["2", "4"]]),
            {"$error": "domain_error"},
        ),
        (
            "singular linear",
            "calc.equation",
            dict(action="linear", matrix=[["1", "2"], ["2", "4"]], rhs=["3", "6"]),
            {"$error": "domain_error"},
        ),
        (
            "inconsistent linear",
            "calc.equation",
            dict(action="classifiedLinear", matrix=[["1", "2"], ["2", "4"]], rhs=["3", "7"]),
            {"classification": "inconsistent"},
        ),
    ]:
        add(name.replace(" ", "-"), name, op, req, checks)
    for coeff, roots in [
        ([1, -6, 11, -6], [(1, 0), (2, 0), (3, 0)]),
        ([1, 2, 5], [(-1, -2), (-1, 2)]),
        ([1, 0, 0, 0, -1], [(-1, 0), (0, -1), (0, 1), (1, 0)]),
        ([1, -6, 9], [(3, 0), (3, 0)]),
    ]:
        add(
            "poly-" + "-".join(map(str, coeff)),
            f"Polynomial roots {coeff}",
            "calc.equation",
            dict(action="polynomial", coefficients=list(map(str, coeff))),
            {"$rootSet": roots},
            absolute="2e-31",
        )
    for expr, fn, x0 in [
        ("cos(x)-x", lambda x: mp.cos(x) - x, 1),
        ("exp(x)-3x", lambda x: mp.exp(x) - 3 * x, 0),
        ("exp(x)-3x", lambda x: mp.exp(x) - 3 * x, 2),
    ]:
        add(
            f"solve-{expr}-{x0}",
            f"{expr} = 0; x₀={x0}",
            "calc.equation",
            dict(action="root", expression=expr, x0=x0, angleUnit="rad"),
            dict(value=mp.findroot(fn, x0)),
            absolute="2e-11",
        )
    for coeff, rel, intervals in [
        ([1, -5, 6], "lt", [(2, 3, False, False)]),
        ([1, 0, -1, 0], "ge", [(-1, 0, True, True), (1, None, True, False)]),
    ]:
        add(
            "ineq-" + rel,
            f"Polynomial inequality {coeff} {rel} 0",
            "calc.inequality.solve",
            dict(coefficients=list(map(str, coeff)), relation=rel),
            {"intervals": [dict(lo=lo, hi=hi, loClosed=lc, hiClosed=hc) for lo, hi, lc, hc in intervals]},
        )
    for n in [2, 3]:
        a = [3, 4] if n == 2 else [2, 3, 6]
        b = [-4, 3] if n == 2 else [3, -2, 0]
        length = mp.sqrt(sum(x * x for x in a))
        cross = (
            [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
            if n == 3
            else [0, 0, a[0] * b[1] - a[1] * b[0]]
        )
        for act, expected in [
            ("norm", length),
            ("dot", 0),
            ("unit", [x / length for x in a]),
            ("angle", 90),
            ("cross", cross),
        ]:
            req = dict(action=act, a=list(map(str, a)), angleUnit="deg")
            if act in ("angle", "dot", "cross"):
                req["b"] = list(map(str, b))
            add(
                f"vec{n}-{act}",
                f"{act}({a}{', ' + str(b) if 'b' in req else ''})",
                "calc.vector",
                req,
                dict(value=expected),
                absolute="4e-32",
            )
    add(
        "vector-axis-angle",
        "Angle between e₁ and e₂ [rad]",
        "calc.vector",
        dict(action="angle", a=["1", "0", "0"], b=["0", "1", "0"], angleUnit="rad"),
        dict(value=mp.pi / 2),
        rel="2e-33",
    )
    add(
        "vector-zero-unit",
        "Normalize (0,0)",
        "calc.vector",
        dict(action="unit", a=["0", "0"]),
        {"$error": "domain_error"},
    )


def statistics():
    xs = [1, 2, 3, 4, 5, 6, 7, 8]

    def summary(data):
        n = len(data)
        avg = mp.mpf(sum(data)) / n
        ss = sum((v - avg) ** 2 for v in data)
        return dict(
            n=n,
            sum=sum(data),
            mean=avg,
            sumSquares=sum(v * v for v in data),
            median=(data[3] + data[4]) / 2,
            q1=(data[1] + data[2]) / 2,
            q3=(data[5] + data[6]) / 2,
            min=data[0],
            max=data[-1],
            sampleStd=mp.sqrt(ss / (n - 1)),
            populationStd=mp.sqrt(ss / n),
        )

    add(
        "summary",
        "One-variable summary of 1 through 8",
        "calc.stats",
        dict(action="summary", values=xs),
        summary(xs),
        absolute="5e-15",
    )
    ys = [3 * x - 5 for x in xs]
    add(
        "paired",
        "Paired summaries of x and 3x−5",
        "calc.stats",
        dict(action="paired", x=xs, y=ys),
        dict(x=summary(xs), y=summary(ys), correlation=1, covariance=15.75),
        absolute="8e-14",
    )
    for model, func, coeff in [
        ("linear", lambda x: 2 - 3 * x, [2, -3]),
        ("quadratic", lambda x: 1 - 2 * x + 3 * x * x, [1, -2, 3]),
        ("exponential", lambda x: 2 * mp.exp(x / 4), [2, 0.25]),
        ("logarithmic", lambda x: 3 + 2 * mp.log(x), [3, 2]),
        ("power", lambda x: 5 * x**3, [5, 3]),
    ]:
        y = [float(func(x)) for x in xs]
        add(
            "fit-" + model,
            f"{model} regression {coeff}, x=1…8",
            "calc.stats",
            dict(action="regression", model=model, x=xs, y=y, forecastAt=9),
            dict(
                coefficients=coeff,
                predictions=y,
                rSquared=1,
                correlation=correlation(xs, y),
                forecast=func(9),
            ),
            absolute="1e-11",
        )
    # Explicit PDF and CDF kernels, independent of Rust's internal approximations.
    # For discrete inverses, choose p strictly between two adjacent CDF jumps.
    distributions = [
        (
            dict(kind="normal", mean=0, sigma=1),
            mp.mpf("1.9599639845"),
            lambda x: mp.exp(-x * x / 2) / mp.sqrt(2 * mp.pi),
            lambda x: (1 + mp.erf(x / mp.sqrt(2))) / 2,
        ),
        (
            dict(kind="binomial", n=12, p=0.25),
            4,
            lambda x: mp.binomial(12, x) * mp.mpf(".25") ** x * mp.mpf(".75") ** (12 - x),
            lambda x: sum(
                mp.binomial(12, k) * mp.mpf(".25") ** k * mp.mpf(".75") ** (12 - k) for k in range(int(x) + 1)
            ),
        ),
        (
            dict(kind="poisson", **{"lambda": 3}),
            4,
            lambda x: 3**x * mp.exp(-3) / mp.factorial(x),
            lambda x: mp.gammainc(int(x) + 1, 3, mp.inf, regularized=True),
        ),
        (
            dict(kind="studentT", df=7),
            mp.mpf("1.25"),
            lambda x: mp.gamma(4) / (mp.sqrt(7 * mp.pi) * mp.gamma(mp.mpf("3.5"))) * (1 + x * x / 7) ** -4,
            lambda x: 1 - mp.betainc(mp.mpf("3.5"), mp.mpf(".5"), 0, 7 / (7 + x * x), regularized=True) / 2,
        ),
        (
            dict(kind="chiSquare", df=4),
            mp.mpf("3.5"),
            lambda x: x * mp.exp(-x / 2) / 4,
            lambda x: mp.gammainc(2, 0, x / 2, regularized=True),
        ),
        (
            dict(kind="f", df1=4, df2=6),
            mp.mpf("1.5"),
            lambda x: (mp.mpf(2) / 3) ** 2 * x / (mp.beta(2, 3) * (1 + mp.mpf(2) * x / 3) ** 5),
            lambda x: mp.betainc(2, 3, 0, 4 * x / (4 * x + 6), regularized=True),
        ),
    ]
    for family, x, pdf, cdf in distributions:
        kind = family["kind"]
        p = (cdf(x) + cdf(x - 1)) / 2 if kind in ("binomial", "poisson") else cdf(x)
        for query, expected in [
            (dict(kind="density", x=float(x)), pdf(x)),
            (dict(kind="cdf", x=float(x)), cdf(x)),
            (dict(kind="survival", x=float(x)), 1 - cdf(x)),
            (dict(kind="inverse", p=float(p)), x),
        ]:
            add(
                f"{kind}-{query['kind']}",
                f"{family} {query}",
                "calc.stats",
                dict(action="distribution", family=family, query=query),
                dict(value=expected),
                absolute="4e-12",
            )
    add(
        "inv-normal-975",
        "InvN(0.975)",
        "calc.stats",
        dict(
            action="distribution",
            family=dict(kind="normal", mean=0, sigma=1),
            query=dict(kind="inverse", p=0.975),
        ),
        dict(value=mp.sqrt(2) * mp.erfinv(mp.mpf(".95"))),
        absolute="2e-14",
    )


def workbook():
    sources = ["2", "3", "=A1+B1", "=SUM(A1:C1)", "=AVG(A1:C1)", "=MIN(A1:C1)", "=MAX(A1:C1)"]
    cells = [dict(address=chr(65 + i) + "1", source=x) for i, x in enumerate(sources)]
    for label, edits, vals in [
        ("original", [], [2, 3, 5, 10, mp.mpf(10) / 3, 2, 5]),
        ("edited", [dict(address="A1", sourceOrNull="9")], [9, 3, 12, 24, 8, 3, 12]),
    ]:
        add(
            "sheet-" + label,
            "A1:G1 formula chain " + label,
            "calc.sheet.recalculate",
            dict(version=1, revision=0, cells=cells, edits=edits),
            {f"cells.{i}.value": n for i, n in enumerate(vals)},
            rel="2e-33",
        )
    add(
        "sheet-cycle",
        "A1=B1+1; B1=A1+1",
        "calc.sheet.recalculate",
        dict(
            version=1,
            revision=0,
            cells=[dict(address="A1", source="=B1+1"), dict(address="B1", source="=A1+1")],
        ),
        {
            "cycles": ["A1", "B1"],
            "cells.0.error": "circular_reference",
            "cells.1.error": "circular_reference",
        },
    )
    fib = [0, 1]
    while len(fib) < 50:
        fib.append(fib[-1] + fib[-2])
    checks = {}
    for i, term in enumerate(fib):
        checks[f"rows.{i}.values.a"] = term
        checks[f"rows.{i}.sums.a"] = sum(fib[: i + 1])
    add(
        "fibonacci",
        "Fₙ and ΣFₖ, n=0…49",
        "calc.recurrence.table",
        dict(
            rules=[dict(id="a", order=2, rhs="a(n+1)+a(n)", seeds=["0", "1"])],
            initialIndex=0,
            start=0,
            count=len(fib),
            step=1,
            withCumulative=True,
        ),
        checks,
    )


def workspace():
    for category, v, u, w, y in [
        ("length", 1, "in", "m", "0.0254"),
        ("length", 1, "mi", "m", "1609.344"),
        ("mass", 1, "lb", "kg", "0.45359237"),
        ("temperature", -40, "C", "F", -40),
        ("area", 1, "acre", "m2", "4046.8564224"),
        ("volume", 1, "us_gal", "L", "3.785411784"),
        ("speed", 36, "km_h", "m_s", 10),
        ("time", 1, "wk", "s", 604800),
        ("data", 1, "GiB", "bit", 2**33),
        ("energy", 1, "kWh", "J", 3600000),
        ("power", 1, "MW", "W", 1000000),
        ("pressure", 1, "atm", "Pa", 101325),
        ("angle", 1, "turn", "arcsec", 1296000),
    ]:
        add(
            "units-" + u + "-" + w,
            f"{v} {u} → {w}",
            "units.convert",
            dict(category=category, value=str(v), **{"from": u, "to": w}),
            dict(value=y),
            rel="2e-33",
        )
    for id_, req, expected in [
        ("change", dict(originalValue=80, newValue=60), dict(value=-25)),
        ("percent", dict(part=-3, total=12), dict(value=-25)),
        ("what", dict(percent=12.5, number=-40), dict(value=-5)),
        ("discount", dict(price=75, discountPercent=20), dict(saved=15, finalPrice=60)),
        ("base", dict(value=72, percent=60), dict(value=120)),
        ("markup", dict(cost=75, sellingPrice=120), dict(profit=45, markup=60, margin=37.5)),
        ("tax", dict(amount=120, ratePercent=20, mode="extract"), dict(net=100, tax=20, total=120)),
        ("tip", dict(bill=160, tipPercent=15, people=4), dict(tipAmount=24, totalBill=184, perPerson=46)),
    ]:
        add("percent-" + id_, f"{id_} {req}", "percent." + id_, req, expected, absolute="2e-13")
    add(
        "percent-zero",
        "Change from zero",
        "percent.change",
        dict(originalValue=0, newValue=1),
        {"$error": "domain_error"},
    )
    add(
        "percent-percent-ui",
        "7 as a percentage of 32",
        "percent.percent",
        dict(part=7, total=32),
        dict(value=21.875),
    )
    add(
        "percent-small-handoff",
        "1e−12 as a percentage of 100, then send it to Standard",
        "percent.percent",
        dict(part=1e-12, total=100),
        dict(value="1e-12"),
    )
    add(
        "percent-tax-ui",
        "Add 20% tax to 125",
        "percent.tax",
        dict(amount=125, ratePercent=20, mode="add"),
        dict(net=125, tax=25, total=150),
    )
    add(
        "percent-tip-ui",
        "Add a 20% tip to 125 and split three ways",
        "percent.tip",
        dict(bill=125, tipPercent=20, people=3),
        dict(perPerson=50, tipAmount=25, totalBill=150),
    )
    add(
        "discount-to-margin",
        "Discount 100 by 25%, then use its selling price against cost 60",
        "percent.markup",
        dict(cost=60, sellingPrice=75),
        dict(profit=15, markup=25, margin=20),
    )
    cases[-1]["inputFrom"] = dict(
        op="percent.discount",
        req=dict(price=100, discountPercent=25),
        field="finalPrice",
        target="sellingPrice",
    )
    for yr in [1900, 2000, 2024]:
        leap = calendar.isleap(yr)
        add(
            f"date-info-{yr}",
            f"{yr} leap year?",
            "date.date_info",
            dict(date=f"{yr}-02-28"),
            dict(isLeapYear=leap, daysInYear=365 + leap),
        )
        add(
            f"date-diff-{yr}",
            f"February 28 to March 1, {yr}",
            "date.days_between",
            dict(startDate=f"{yr}-02-28", endDate=f"{yr}-03-01", includeEndDay=False),
            dict(totalDays=(date(yr, 3, 1) - date(yr, 2, 28)).days),
        )
        add(
            f"date-month-{yr}",
            f"January 31 + 1 month, {yr}",
            "date.add_subtract",
            dict(date=f"{yr}-01-31", operation="add", months="1", calendar={}),
            dict(resultDate=f"{yr}-02-{28 + leap}", monthClamped=True),
        )
    add(
        "date-age",
        "Age of a Feb 29 birthday on 2023-02-28",
        "date.age",
        dict(birthDate="2000-02-29", asOfDate="2023-02-28", leapDayRule="feb28"),
        dict(years=23, totalDays=(date(2023, 2, 28) - date(2000, 2, 29)).days),
    )
    add(
        "date-countdown",
        "Custom start Feb 28 23:30 → Mar 1 01:15, leap 2024",
        "date.countdown",
        dict(
            now=dict(date="2024-02-28", time="23:30", utcOffsetMinutes=0),
            target=dict(date="2024-03-01", time="01:15", utcOffsetMinutes=0),
        ),
        dict(totalSeconds=(24 * 60 + 105) * 60),
    )
    add(
        "date-business",
        "Mon–Fri 2024-04-01…05 inclusive, one Wednesday holiday",
        "date.business_days",
        dict(
            startDate="2024-04-01",
            endDate="2024-04-05",
            includeEndDay=True,
            calendar={
                "weekend": [6, 7],
                "preset": "none",
                "customHolidays": [
                    dict(id="c-00000001", name="Midweek break", kind="date", date="2024-04-03")
                ],
            },
        ),
        dict(businessDays=4, holidayDays=1),
    )
    for name, keys, want in [
        ("repeat", ["5", "add", "7", "equals", "equals"], 19),
        ("percent", ["2", "0", "0", "add", "1", "0", "percent", "equals"], 220),
    ]:
        add("standard-" + name, " ".join(keys), "calc.standard.eval", dict(keys=keys), dict(display=want))
    bank = dict(slots=[dict(value=str(i + 1)) for i in range(20)])
    for action, params, checks in [
        ("mr", dict(slot=19), dict(recalled=20)),
        ("m_plus", dict(value="0.25", slot=19), dict(recalled="20.25")),
        ("m_minus", dict(value="3", slot=0), dict(recalled=-2)),
        ("ms", dict(value="200"), {"memory.slots.0.value": 200, "memory.slots.19.value": 19}),
        ("mc", dict(slot=0), {"memory.slots.0.value": 2}),
    ]:
        add(
            "memory-" + action,
            f"20-slot bank, {action} {params}",
            "calc.memory",
            dict(action=action, memory=bank, **params),
            checks,
        )
    for num in [(1 << 63) - 1, 1 << 63, (1 << 64) - 1, 0]:
        add(
            f"prog-base-{num}",
            f"QWORD {num} base conversions",
            "prog.eval",
            dict(keys=[dict(set_value=dict(value=hex(num)[2:], radix="hex"))]),
            {
                "readouts.decUnsigned": str(num),
                "readouts.decSigned": str(num if num < 2**63 else num - 2**64),
                "readouts.hexRaw": format(num, "X"),
                "readouts.octRaw": format(num, "o"),
                "readouts.binRaw": format(num, "b"),
            },
        )
    x = 0x8FEDCBA987654321
    mask = (1 << 64) - 1
    for op, y, want in [
        ("and", 255, x & 255),
        ("xor", 65535, x ^ 65535),
        ("or", 15, x | 15),
        ("lsh", 5, (x << 5) & mask),
        ("rsh", 5, ((x - 2**64) >> 5) & mask),
        ("rol_by", 5, ((x << 5) | (x >> 59)) & mask),
        ("ror_by", 5, ((x >> 5) | (x << 59)) & mask),
    ]:
        add(
            "prog-" + op,
            f"0x{x:X} {op} {y}",
            "prog.eval",
            dict(
                keys=[
                    dict(set_value=dict(value=format(x, "X"), radix="hex")),
                    op,
                    dict(set_value=dict(value=format(y, "X"), radix="hex")),
                    "equals",
                ]
            ),
            {"readouts.decUnsigned": str(want)},
        )
    add(
        "prog-toggle",
        "Toggle bit 63 on zero",
        "prog.toggle_bit",
        dict(index=63),
        {"readouts.decSigned": str(-(1 << 63))},
    )
    add(
        "prog-rotate-ui",
        "QWORD ROL(2⁶³)",
        "prog.eval",
        dict(keys=[dict(set_value=dict(value="8000000000000000", radix="hex")), "rol"]),
        {"readouts.decUnsigned": "1", "readouts.hexRaw": "1"},
    )


def projection(case, path, response):
    if path == "$error":
        if response["ok"] != "false":
            raise ValueError("expected rejected request")
        return response["error"]["code"]
    r = response["result"]
    if case["op"] == "geometry.scene" and path == "$poleBranches":
        from geometry_oracle import pole_branches
        return pole_branches(r["objects"][0]["paths"])
    if case["op"].startswith("graph3d.") and path.startswith("$"):
        from graph3d_oracle import project_graph3d
        return project_graph3d(case, path, r)
    if path == "$rootSet":
        return [[z["re"], z["im"]] for z in r["roots"]]
    if path == "$segmentCrossings":
        return [
            sum(
                min(p[0], q[0]) < x < max(p[0], q[0])
                for seg in r["curves"][0]["segments"]
                for p, q in zip(seg, seg[1:])
            )
            for x in case["poles"]
        ]
    if path == "$branches":
        return len(r["curves"][0]["segments"])
    if path in ("$foci", "$vertices"):
        return r["features"][path[1:]]
    if path == "$curveSamples":
        segments = r["curves"][0]["segments"]
        if len(segments) != 1 or len(segments[0]) != case["req"]["pixelWidth"] + 1:
            raise ValueError("The closed curve must form one complete sampled path")
        return segments[0][::10]
    if path == "$asymptoteSlopes":
        return sorted(-a / b for a, b, _ in r["features"]["asymptotes"])
    if path == "$directrixX":
        a, _, c = r["features"]["directrices"][0]
        return -c / a
    if path == "$vertexRadius":
        center = r["features"]["center"]
        vertices = r["features"]["vertices"]
        return math.dist(vertices[0], center)
    if path == "$dynaPeak":
        pts = [p for seg in r["sample"]["curves"][0]["segments"] for p in seg]
        point = min(pts, key=lambda p: abs(p[0] - math.pi / 2))
        if abs(point[0] - math.pi / 2) > 1e-12:
            raise ValueError("missing sampled x = π/2")
        return point[1]
    if path == "$identityResidual":
        a = mp.matrix([[mp.mpf(x) for x in row] for row in case["req"]["a"]])
        inv = mp.matrix([[mp.mpf(x) for x in row] for row in r["value"]])
        return mp.nstr(max(abs(x) for x in a * inv - mp.eye(a.rows)), 40)
    for key in path.split("."):
        r = r[int(key)] if isinstance(r, list) else r[key]
    return r


def measure(got, want, case, *, literal=False):
    if isinstance(want, dict):
        if not isinstance(got, dict):
            raise ValueError("expected an object")
        return combine([measure(got[k], v, case, literal=literal) for k, v in want.items()])
    if isinstance(want, (list, tuple)):
        if not isinstance(got, list) or len(got) != len(want):
            raise ValueError("different number of results")
        return combine([measure(a, b, case, literal=literal) for a, b in zip(got, want)])
    if literal or isinstance(want, bool) or want is None:
        return (type(got) is type(want) and got == want), None, None
    try:
        expected = mp.mpf(want)
    except (ValueError, TypeError):
        return got == want, None, None
    if got is None or isinstance(got, bool):
        raise ValueError("missing numeric output")
    actual = mp.mpf(str(got))
    delta = abs(actual - expected)
    relative = delta / abs(expected) if expected else None
    return delta <= mp.mpf(case["atol"]) + mp.mpf(case["rtol"]) * abs(expected), delta, relative


def combine(checks):
    return (
        all(v[0] for v in checks),
        max((v[1] for v in checks if v[1] is not None), default=None),
        max((v[2] for v in checks if v[2] is not None), default=None),
    )


def judge(case, raw):
    out = json.loads(raw)
    got = {}
    stats = []
    try:
        for path, expected in case["checks"].items():
            actual = projection(case, path, out)
            got[path] = actual
            if path in ("$rootSet", "$foci", "$vertices"):
                # Match complete multisets, including repeated roots, without relying on ordering.
                choices = [measure(list(p), expected, case) for p in permutations(actual)]
                stats.append(min(choices, key=lambda x: (not x[0], x[1])))
            else:
                stats.append(
                    measure(
                        actual,
                        expected,
                        case,
                        literal=path in ("linearText", "exactPoint") or path.endswith(("binRaw", "octRaw", "hexRaw")),
                    )
                )
        ok, absolute, relative = combine(stats)
        return dict(
            passed=bool(ok),
            actual=got,
            absolute=mp.nstr(absolute, 8) if absolute is not None else None,
            relative=mp.nstr(relative, 8) if relative is not None else None,
        )
    except (TypeError, ValueError, IndexError, KeyError, ZeroDivisionError) as exc:
        return dict(
            passed=False, actual=out.get("error") or got, error=str(exc), absolute=None, relative=None
        )


# SHA-256 of canonical JSON [request, certified fields]. These digests pin the
# offline adapters, including the declared order of coefficients and groups.
STRD_PINS = {
    "StRD-NumAcc1": "ad5583f109650d2b99c21bc8b6b3c945c1739c52f24f65d49ec6aa22b488e433",
    "StRD-NumAcc4": "927a06ab5764d3eeb9966a43f1bb43ea835e82cd130c0f15727bde61487811ca",
    "StRD-Pontius": "77e933e620a6ad562ea3788c4d14ae92c6cd8f205fe3256f21721a42a2ce36c6",
    "StRD-SiRstv": "a80696077759a3ddb69530261cc684b99c03265a97c1b152d7271250ab0dfcd0",
}


def sprint_random(req):
    """Index the published SplitMix64 permutation directly with Python integers.

    https://prng.di.unimi.it/splitmix.c supplies the generator parameters.
    Normal sampling uses a 100-digit Box–Muller transform of two grid values.
    """
    modulus = 1 << 64
    def word(seed, index):
        state = (seed + (index + 1)*0x9E3779B97F4A7C15) % modulus
        for shift, multiplier in [(30, 0xBF58476D1CE4E5B9), (27, 0x94D049BB133111EB)]:
            state = ((state ^ (state >> shift))*multiplier) % modulus
        return state ^ (state >> 31)
    action = req["action"]
    if action == "ranStream":
        return mp.mpf(word(req["streamId"], req["step"]))/modulus
    if action == "ranBin":
        # All trials succeed at p=1 for every valid uniform generator.
        if req["p"] != "1":
            raise ValueError("binomial endpoint fixture requires p=1")
        return [req["n"]]*req["count"]
    words = (word(req["seed"], i) for i in range(4*req["count"]))
    if action == "ranInt":
        width = req["max"]-req["min"]+1
        accepted = (w for w in words if w >= modulus % width)
        return [req["min"] + next(accepted)%width for _ in range(req["count"])]
    grid = (mp.mpf(w)/modulus for w in words)
    if action == "ranList":
        return [next(grid) for _ in range(req["count"])]
    if action == "ranNorm":
        return [mp.mpf(req["mean"]) + mp.mpf(req["sigma"])*mp.sqrt(-2*mp.log1p(-next(grid)))
                * mp.cos(2*mp.pi*next(grid)) for _ in range(req["count"])]
    raise ValueError("unknown random sampler")


def sprint_reference(name, req):
    from scipy import stats
    if name == "temperatureDifference":
        return str(Decimal("274.15") - Decimal("273.15"))
    if name in ("randomValues", "randomStream"):
        return sprint_random(req)
    if name == "biasedCoin":
        # The established simulator maps a uint32 word into 10,000 equal
        # discrete mass units by multiply-high with rejection of a short tail.
        limit = 1 << 32
        state = req["seed"]
        lower_mass = int(Decimal(str(req["probabilities"][0]))*10000)
        values = []
        while len(values) < req["trials"]:
            state = (1664525*state+1013904223)%limit
            bucket, remainder = divmod(state*10000, limit)
            if remainder >= limit % 10000:
                values.append(int(bucket >= lower_mass))
        return values
    if name == "squares":
        return [n * n for n in range(req["start"], req["start"] + req["count"])]
    if name == "normalCdfs":
        return [mp.erfc(-mp.mpf(str(q["x"]))/mp.sqrt(2))/2 for q in req["queries"]]
    if name in ("normalHigh", "normalLow", "zHigh", "zLow"):
        z = mp.sqrt(2) * mp.erfinv(mp.mpf(str(req["query"]["area"])))
        if name.endswith("Low"):
            z = -z
        return z if name.startswith("z") else req["family"]["mean"] + req["family"]["sigma"] * z
    if name in ("ciLower", "ciUpper"):
        method = {"clopperPearson": "exact", "wilson": "wilson"}[req["intervalMethod"]]
        ci = stats.binomtest(req["sample"]["successes"], req["sample"]["n"]).proportion_ci(req["level"], method)
        return float(ci.low if name == "ciLower" else ci.high)
    if name in ("welchF", "welchP"):
        groups = [[v for g, v in zip(req["factorA"], req["values"]) if g == group]
                  for group in sorted(set(req["factorA"]))]
        test = stats.f_oneway(*groups, equal_var=False)
        return float(test.statistic if name == "welchF" else test.pvalue)
    if name == "weightedFit":
        # Weighted normal equations, solved exactly over the rationals.
        from fractions import Fraction
        x, y, weights = req["x"], req["y"], req["freq"]
        total = sum(weights)
        sx, sy = sum(f*v for f,v in zip(weights,x)), sum(f*v for f,v in zip(weights,y))
        sxx = sum(f*v*v for f,v in zip(weights,x))
        sxy = sum(f*a*b for f,a,b in zip(weights,x,y))
        slope = Fraction(total*sxy-sx*sy, total*sxx-sx*sx)
        return [mp.mpf(v.numerator)/v.denominator for v in ((sy-slope*sx)/total, slope)]
    if name == "gaussianArea":
        # Closed-form antiderivative, independent of production quadrature.
        return mp.sqrt(mp.pi)/2000 * (mp.erf(863) + mp.erf(137))
    analytic = {
        "sqrt2": lambda: mp.sqrt(2), "sqrt3": lambda: mp.sqrt(3),
        "polarAngle": lambda: mp.degrees(mp.atan2(4,3)),
        "sixthTurn": lambda: mp.asin(mp.mpf("0.5")), "threeQuarterPi": lambda: mp.arg(mp.mpc(-1,1)),
        "sectionArea": lambda: mp.pi * (5**2 - 3**2), "modPower": lambda: pow(2,100,97),
        "ellipseEccentricity": lambda: mp.sqrt(1-mp.mpf(3)**2/5**2),
    }
    return analytic[name]()


def sprint_json(value):
    if isinstance(value, mp.mpf):
        if not mp.isfinite(value):
            raise ValueError("non-finite independent reference")
        return mp.nstr(value, 100)
    if isinstance(value, Decimal):
        return str(value)
    raise TypeError(type(value))


def sprint_strd_verify(case):
    from hashlib import sha256
    id_, r, checks = case["id"], case["req"], case["checks"]
    payload = json.dumps([r, checks], sort_keys=True, separators=(",", ":")).encode()
    if sha256(payload).hexdigest() != STRD_PINS[id_]:
        raise ValueError("Pinned StRD adapter changed: " + id_)
    # Independently recompute published fields from decimal observations. The
    # NIST source values are printed to about 15 significant digits.
    if id_.startswith("StRD-NumAcc"):
        x = [mp.mpf(str(v)) for v in r["values"]]
        weights = r.get("frequency", [1]*len(x))
        n = sum(weights)
        mean = mp.fdot(x, weights)/n
        variance = mp.fsum(f*(v-mean)**2 for f,v in zip(weights,x))/(n-1)
        reproduced = dict(mean=mean, sampleStd=mp.sqrt(variance))
    elif id_ == "StRD-Pontius":
        design = mp.matrix([[x*x,x,1] for x in r["x"]])
        y = mp.matrix([mp.mpf(str(v)) for v in r["y"]])
        coef, residual = mp.qr_solve(design, y)
        total_ss = mp.fsum((v-mp.fsum(y)/len(y))**2 for v in y)
        reproduced = dict(coefficients=list(coef), mse=residual**2/(len(y)-3), rSquared=1-residual**2/total_ss)
    else:
        groups = [[mp.mpf(str(v)) for g,v in zip(r["factorA"],r["values"]) if g == k]
                  for k in sorted(set(r["factorA"]))]
        mean = mp.fsum(mp.fsum(group) for group in groups)/len(r["values"])
        means = [mp.fsum(group)/len(group) for group in groups]
        ss_a = mp.fsum(len(group)*(mu-mean)**2 for group,mu in zip(groups,means))
        ss_e = mp.fsum((v-mu)**2 for group,mu in zip(groups,means) for v in group)
        df_a, df_e = len(groups)-1, len(r["values"])-len(groups)
        reproduced = {"statistic": (ss_a/df_a)/(ss_e/df_e), "rows.0.ss": ss_a, "rows.1.ss": ss_e,
                      "rows.0.df": df_a, "rows.1.df": df_e, "rows.0.ms": ss_a/df_a, "rows.1.ms": ss_e/df_e}
    for path, expected in checks.items():
        values = reproduced[path] if isinstance(expected, list) else [reproduced[path]]
        published = expected if isinstance(expected, list) else [expected]
        if any(not mp.almosteq(a, mp.mpf(str(b)), rel_eps=mp.mpf("1e-14")) for a,b in zip(values,published)):
            raise ValueError(f"{id_} {path}: observations disagree with published statistics")


def sprint_references(manifest):
    if len({c["id"] for c in manifest}) != len(manifest) or not manifest:
        raise ValueError("empty or duplicate sprint registration")
    expected = []
    for c in manifest:
        if not c["checks"]:
            raise ValueError("missing expectations " + c["id"])
        checks = {path: sprint_reference(target[1:], c["req"])
                  if isinstance(target, str) and target.startswith("@") else target
                  for path, target in c["checks"].items()}
        resolved = {**c, "checks": checks}
        if c["id"].startswith("StRD-"):
            sprint_strd_verify(c)
            resolved["fixtureSha256"] = STRD_PINS[c["id"]]
        expected.append(resolved)
    return expected


def sprint_curve(curve):
    points = [p for segment in curve["segments"] for p in segment]
    if len(points) < 8 or curve.get("error") or len({tuple(p) for p in points}) < 8:
        raise ValueError("missing sampled curve or insufficient distinct points")
    return points


def sprint_grid(req, result):
    mesh, = result["meshes"]
    nx = req.get("uResolution", req["resolution"])
    ny = req.get("vResolution", req["resolution"])
    if mesh["rows"] != ny+1 or mesh["cols"] != nx+1 or len(mesh["points"]) != (nx+1)*(ny+1):
        return False
    expected = []
    for j in range(ny+1):
        for i in range(nx+1):
            x = req["xRange"][0]+(req["xRange"][1]-req["xRange"][0])*i/nx
            y = req["yRange"][0]+(req["yRange"][1]-req["yRange"][0])*j/ny
            z = x+y
            if req["zRange"][0] <= z <= req["zRange"][1]:
                expected.append([x,y,z])
    # Clipped vertices have no coordinate. Compare complete point sets to
    # avoid coupling our reference to row-major versus column-major traversal.
    actual = sorted(p for p in mesh["points"] if p is not None)
    return len(actual) == len(expected) and all(math.dist(a,b) < 1e-12 for a,b in zip(actual,sorted(expected)))


def sprint_sim_columns(req, r):
    from itertools import accumulate
    columns, trials = r["columns"], r["trials"]
    if len(trials) != req["trials"] or any(len(row) != req.get("draws",1) for row in trials):
        return False
    flat = [row[0] for row in trials]
    if req["kind"] == "dice":
        return (all(1 <= x <= 6 for row in trials for x in row)
                and all(columns["draw" + str(i+1)] == [row[i] for row in trials] for i in range(3))
                and columns["sum"] == [sum(row) for row in trials])
    if req["kind"] == "coin":
        return all(face in (0,1) for face in flat) and columns["outcome"] == flat and columns["cumulativeHeads"] == list(accumulate(flat))
    if sorted(flat) != list(range(1,53)) or columns["card"] != flat:
        return False
    # Card numbering starts at 1 (ace of the first suit). Accept zero- or
    # one-based display indices only when every row uses the same convention.
    ranks, suits = columns["rank"], columns["suit"]
    return (len(ranks) == len(suits) == len(flat)
            and any(ranks == [(c-1)%13+offset for c in flat] for offset in (0,1))
            and any(suits == [(c-1)//13+offset for c in flat] for offset in (0,1)))


def sprint_metadata(result, key, group, nested_key=None, *, optional=False):
    """Read the shared diagnostics/provenance record or its flattened form."""
    nested = result.get(group, {})
    if nested is None:
        nested = {}
    if not isinstance(nested, dict):
        raise ValueError(f"invalid {group} metadata")
    field = nested_key or key
    if key in result:
        value = result[key]
        if field in nested and (type(value) is not type(nested[field]) or value != nested[field]):
            raise ValueError(f"conflicting flat and nested {key}")
        return value
    if optional:
        return nested.get(field)
    return nested[field]


def sprint_project(case, path, steps):
    req = case["req"]
    out = json.loads(steps[0]["raw"])
    if path in ("$error", "$semanticError"):
        if out.get("ok") != "false":
            raise ValueError("expected a structured rejection")
        error = out["error"]
        if path == "$error":
            return error["code"]
        return error["code"] in ("unbound_variable","unknown_variable","unknown_symbol","unbound_symbol",
                                 "invalid_expression","domain_error","invalid_input")
    if out.get("ok") != "true":
        raise ValueError(str(out.get("error")))
    r = out["result"]
    if path in ("catalogEdition", "constantsEdition"):
        edition = {"catalogEdition": "unitsCatalogEdition", "constantsEdition": "constantsCatalogEdition"}[path]
        return sprint_metadata(r, path, "provenance", edition)
    # Missing estimates can be null or omitted. A numerical result explicitly
    # required by an operation (e.g. solver residual) still goes through the
    # ordinary required-field lookup and numerical comparison below.
    if case["checks"][path] is None and path in ("conditionEstimate", "residual", "errorEstimate", "rigorousBound"):
        return sprint_metadata(r, path, "diagnostics", optional=True)
    if path == "$lookupStatus":
        # Catalog lookup has no iterative solution or empirical error estimate.
        # The descriptor as a whole is optional. Never invent a status field.
        for key in ("convergence", "missingDiagnosticStatus"):
            status = sprint_metadata(r, key, "diagnostics", optional=True)
            if status is not None and status not in ("unknown", "not_applicable"):
                return False
        return True
    if path == "$verticesOrdered":
        return sorted(r["features"]["vertices"], key=lambda p: tuple(round(v, 12) for v in p))
    if path == "$eigenPairs":
        return sorted([[mp.mpf(z["re"]),mp.mpf(z["im"])] for z in r["eigenvalues"]])
    if path == "$complexMatrix":
        matrix = r["valueComplex"] if "valueComplex" in r else r["value"]
        return [[[z["re"],z["im"]] if isinstance(z,dict) else z for z in row] for row in matrix]
    if path == "$numericDisplay":
        display = r["linearText"].lower()
        return ["e" in display, str(Decimal(display))]
    if path == "$sheetValues":
        return {c["address"]: c["value"] for c in r["cells"]}
    if path == "$recurrenceValues":
        return [row["values"]["a"] for row in r["rows"]]
    if path == "$mixedResiduals":
        curves = {curve["id"]: curve for curve in r["curves"]}
        if set(curves) != {"f1","f2","f3"}:
            raise ValueError("wrong mixed plot slots")
        residuals = []
        for slot, mode in zip(("f1","f2","f3"), ("rect","polar","parametric")):
            curve = curves[slot]
            if curve["plotType"] != mode:
                raise ValueError("wrong per-slot plot type")
            pts = sprint_curve(curve)
            if mode == "rect":
                residuals.append(max(abs(x-y) for x,y in pts))
            else:
                a = 1 if mode == "polar" else 2
                if {((x>0),(y>0)) for x,y in pts if abs(x)>1e-5 and abs(y)>1e-5} != {(False,False),(True,False),(False,True),(True,True)}:
                    raise ValueError("missing quadrants of the periodic curve")
                residuals.append(max(abs((x/a)**2+y*y-1) for x,y in pts))
        return residuals
    if path == "$dynaResidual":
        pts = sprint_curve(r["sample"]["curves"][0])
        if req.get("plotType") == "polar":
            return max(abs(math.hypot(x,y)-3) for x,y in pts)
        return max(abs(y-(6*x+1)) for x,y in pts)
    if path == "$searchDiagnostics":
        return (isinstance(r["truncated"],bool) and r["searchIntervals"] > 0
                and r["tolerance"] > 0 and bool(r["method"]))
    if path == "$meshGrid":
        return sprint_grid(req, r)
    if path == "$batchValues":
        return [p["value"] for p in r["probabilities"]]
    if path == "$inferenceMetadata":
        return bool(r["methodMetadata"]) and isinstance(r["assumptions"],list) and bool(r["assumptions"])
    if path == "$quadDiagnostics":
        estimate = sprint_metadata(r, "errorEstimate", "diagnostics", optional=True)
        if estimate is not None:
            # Decimal strings and binary64 JSON numbers are both admissible.
            numeric = mp.mpf(str(estimate))
            if not mp.isfinite(numeric) or numeric < 0:
                return False
        return type(r["evaluations"]) is int and r["evaluations"] > 0 and bool(r["method"])
    if path == "$trialColumns":
        return sprint_sim_columns(req, r)
    if path == "$poolChain":
        if len(steps) != 3:
            return False
        first, second, combined = [json.loads(step["raw"])["result"] for step in steps]
        pool = list(req["weights"])
        for row in first["trials"]:
            pool[row[0]-1] -= 1
        draws = [x for row in combined["trials"] for x in row]
        return (first["remainingPool"] == pool and len(first["trials"]) == req["trials"]
                and len(second["trials"]) == case["continueTrials"] and first["trials"]+second["trials"] == combined["trials"]
                and [draws.count(i+1) for i in range(len(pool))] == req["weights"]
                and second["remainingPool"] == combined["remainingPool"] == [0]*len(pool)
                and second["nextSeed"] == combined["nextSeed"])
    if path == "$platformProfiles":
        states = {"available", "unavailable", "preview", "requires_permission"}
        profiles = r["platformProfiles"]
        capabilities = ("miniWindows","windowChrome","osCalcKey","workerCancellation","scientificMath","geometry","graph3d","offlineManual")
        return (all(profiles[p][k] in states for p in ("native_desktop","browser_pwa","single_file","native_mobile") for k in capabilities)
                and profiles["native_desktop"]["miniWindows"] == "available"
                and profiles["native_desktop"]["osCalcKey"] in ("available","requires_permission")
                and all(profiles[p][k] == "unavailable" for p in ("browser_pwa","single_file","native_mobile") for k in ("miniWindows","osCalcKey")))
    for key in path.split("."):
        r = r[int(key)] if isinstance(r,list) else r[key]
    return r


def sprint_judge(case, steps):
    # Each failed field survives independently in the report, including missing
    # or malformed diagnostics. Raw envelopes accompany the report in Node.
    checks = {}
    for path, expected in case["checks"].items():
        try:
            actual = sprint_project(case,path,steps)
            literal = case["id"] == "SA-EX-04" and path in ("value", "unit", "definitionExact", "standardUncertainty", "constantsEdition")
            passed, absolute, relative = measure(actual, expected, case, literal=literal)
            checks[path] = {"pass": bool(passed), "absolute": None if absolute is None else mp.nstr(absolute,12),
                            "relative": None if relative is None else mp.nstr(relative,12)}
            if "minLre" in case:
                lre = -mp.log10(relative) if relative else mp.inf
                checks[path].update(lre=str(lre) if not mp.isfinite(lre) else mp.nstr(lre,12),
                                    **{"pass": bool(passed and lre >= case["minLre"])})
        except (KeyError, ValueError, ArithmeticError, IndexError, TypeError) as exc:
            checks[path] = {"pass": False, "error": str(exc)}
    if case.get("repeat"):
        checks["$seedReplay"] = {"pass": len(steps) == 2 and steps[0] == steps[1]}
    return {"passed": all(row["pass"] for row in checks.values()), "checks": checks}


def sprint_main(command):
    import hashlib
    import subprocess
    from pathlib import Path
    import scipy
    import numpy
    mp.mp.dps = 100
    versions = dict(python=sys.version.split()[0], mpmath=mp.__version__, scipy=scipy.__version__, numpy=numpy.__version__)
    def digest(rows):
        canonical = json.dumps(rows, default=sprint_json, sort_keys=True, separators=(",",":"), allow_nan=False)
        return hashlib.sha256(canonical.encode()).hexdigest()
    if command == "v3-sprint-selfcheck":
        module = Path(__file__).with_name("math-stress-v3-sprint.mjs")
        manifest = json.loads(subprocess.check_output(["node", str(module), "--manifest"], encoding="utf-8"))
        first = sprint_references(manifest)
        reference_hash = digest(first)
        if reference_hash != digest(sprint_references(manifest)):
            raise ValueError("independent expectations changed on repeat")
        # Guard rejection/precision paths against false success, including a
        # representable decimal that would underflow in a binary64 comparator.
        tiny = next(c for c in first if c["id"] == "v3-matrix-scaled-inverse")
        broken = [{"raw": json.dumps(dict(ok="true", result=dict(value=[[0,0],[0,0]])))}]
        if sprint_judge(tiny, broken)["passed"]:
            raise ValueError("scoring treated a nonzero inverse as zero")
        for code in ("unknown_op", "invalid_request"):
            failure = [{"raw": json.dumps(dict(ok="false", error=dict(code=code, message="schema mismatch")))}]
            if any(sprint_judge(c,failure)["passed"] for c in first if not c.get("deferred")):
                raise ValueError("schema or dispatch failure passed a semantic check")
        constant = next(c for c in first if c["id"] == "SA-EX-04")
        def check_wire(case, result, want):
            observed = sprint_judge(case, [{"raw": json.dumps(dict(ok="true", result=result))}])
            if observed["passed"] != want:
                raise ValueError(f"{case['id']} comparator contract failed: {observed['checks']}")
        identity = {key:value for key,value in constant["checks"].items() if value is not None and not key.startswith("$")}
        check_wire(constant, identity, True)
        for status in ("not_applicable", "unknown"):
            nested = {**identity, "provenance": {"constantsCatalogEdition": identity["constantsEdition"]},
                      "diagnostics": {"rigorousBound": None, "errorEstimate": None, "convergence": status}}
            nested.pop("constantsEdition")
            check_wire(constant, nested, True)
            check_wire(constant, {**identity, "rigorousBound": None, "missingDiagnosticStatus": status}, True)
        for field in ("conditionEstimate", "residual", "errorEstimate", "rigorousBound"):
            for fake in (0, False, "0"):
                check_wire(constant, {**identity, field: fake}, False)
                check_wire(constant, {**identity, "diagnostics": {field: fake}}, False)
                check_wire(constant, {**identity, field: None, "diagnostics": {field: fake}}, False)
        check_wire(constant, {**identity, "standardUncertainty": 0}, False)
        check_wire(constant, {**identity, "diagnostics": {"convergence": "converged"}}, False)
        solver = next(c for c in first if c["id"] == "v3-solver-trajectory")
        solver_wire = dict(solver["checks"])
        solver_wire.pop("rigorousBound")
        check_wire(solver, solver_wire, True)
        solver_wire.pop("residual")
        check_wire(solver, solver_wire, False)
        answer = dict(references=len(first), executable=sum(not c.get("deferred",False) for c in first),
                      assuranceVectors=sum(c["id"].startswith("SA-EX") for c in first), strd=len(STRD_PINS),
                      sha256=reference_hash, tools=versions)
    elif command == "v3-sprint-references":
        refs = sprint_references(json.load(sys.stdin))
        answer = dict(cases=refs, tools=versions, sha256=digest(refs))
    elif command == "v3-sprint-judge":
        data = json.load(sys.stdin)
        indexed = {c["id"]: c for c in sprint_references(data["manifest"]) if not c.get("deferred")}
        if list(indexed) != [v["id"] for v in data["observations"]]:
            raise ValueError("missing, duplicate or unexpected observations")
        answer = []
        for obs in data["observations"]:
            case = indexed[obs["id"]]
            native = sprint_judge(case,obs["native"])
            wasm = sprint_judge(case,obs["wasm"])
            answer.append(dict(id=obs["id"], native=native, wasm=wasm, parity=obs["parity"],
                               **{"pass": native["passed"] and wasm["passed"] and obs["parity"]}))
    else:
        raise ValueError("unknown sprint command")
    print(json.dumps(answer, default=sprint_json, allow_nan=False))


if __name__ == "__main__" and sys.argv[1].startswith("v3-sprint-"):
    sprint_main(sys.argv[1])
elif __name__ == "__main__":
    from pathlib import Path
    from runpy import run_path
    from stat_lists_oracle import add_lists
    add_lists(add, cases)
    run_path(str(Path(__file__).with_name("stats-inference-oracle.py")))["register"](add, cases)
    run_path(str(Path(__file__).with_name("stats-models-oracle.py")))["add_models"](add)
    from financial_oracle import add_financial
    add_financial(add)
    everyday()
    science()
    database()
    calculus_graph()
    algebra()
    statistics()
    workbook()
    workspace()
    from math_bundle_oracle import bundle_cases
    bundle_cases(add)
    from graph3d_oracle import add_graph3d
    add_graph3d(add)
    from geometry_oracle import add_geometry
    add_geometry(add)
    if sys.argv[1] == "cases":
        print(json.dumps(cases, default=encode, allow_nan=False))
    elif sys.argv[1] == "judge":
        records = json.load(sys.stdin)
        indexed = {c["id"]: c for c in cases}
        print(
            json.dumps(
                [
                    dict(
                        id=item["id"],
                        native=judge(indexed[item["id"]], item["native"]),
                        wasm=judge(indexed[item["id"]], item["wasm"]),
                    )
                    for item in records
                ],
                default=encode,
                allow_nan=False,
            )
        )
    else:
        sys.exit("Choose cases or judge")

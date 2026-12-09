"""Independent Euclidean construction, locked-drag and motion references."""

from fractions import Fraction
from math import cos, pi, sin, sqrt


def add_geometry(add):
    def point(name, x, y):
        return dict(kind="point", id=name, x=x, y=y)

    def object_(name, kind, *refs, **fields):
        return dict(id=name, kind=kind, refs=refs, **fields)

    def measure(kind, *refs, **fields):
        return dict(kind=kind, refs=refs, **fields)

    def scene(name, title, objects, measures, expected, **extra):
        request = dict(objects=objects, measures=measures, **extra)
        checks = expected if isinstance(expected, dict) else {"values": expected}
        add("geo-" + name, title, "geometry.scene", request, checks,
            absolute="2e-7", rel="1e-9")

    # The engine may select different feasible positions for unpinned vertices.
    # Only the dragged point and the geometric invariants are determined.
    triangle = [point("A", -2, -1), point("B", 1, -1), point("C", 1, 3)]
    sides = [measure("distance", "A", "B"), measure("distance", "B", "C"),
             measure("distance", "A", "C")]
    square_residual = measure("expression", expression="@1^2+@2^2-@3^2")
    for vertex, x, y in [("A", -3, -2), ("B", 2, -2), ("C", 3, 2)]:
        measures = sides + [square_residual, measure("angle", "A", "B", "C"),
                            measure("x", vertex), measure("y", vertex)]
        request = dict(objects=triangle, measures=measures, drag=dict(id=vertex, x=x, y=y),
                       constraints=[measure("angle", "A", "B", "C", value=90)])
        add("geo-locked-angle-" + vertex, "Drag " + vertex + " with angle ABC fixed at 90°",
            "geometry.scene", request, {"values.3": 0, "values.4": 90, "values.5": x, "values.6": y},
            absolute="2e-7", rel="1e-9")

    scene("locked-length", "Move an endpoint of a segment locked at five units",
          [point("A", -2, -1), point("B", 1, 3)], [measure("distance", "A", "B")], [5],
          drag=dict(id="B", x=3, y=2), constraints=[measure("length", "A", "B", value=5)])

    # A(-3,-2), B(3,-2), C(-1,2) have O=(0,-1). H=A+B+C-2O
    # and G=(A+B+C)/3. Check the intersections themselves as well as OG:GH.
    vertices = [point("A", -3, -2), point("B", 3, -2), point("C", -1, 2)]
    centers = vertices + [
        object_("AB", "line", "A", "B"), object_("BC", "line", "B", "C"),
        object_("M", "midpoint", "A", "B"), object_("N", "midpoint", "B", "C"),
        object_("CM", "line", "C", "M"), object_("AN", "line", "A", "N"),
        object_("G", "intersection", "CM", "AN"),
        object_("P", "perpendicularBisector", "A", "B"),
        object_("Q", "perpendicularBisector", "B", "C"), object_("O", "intersection", "P", "Q"),
        object_("ACt", "perpendicular", "BC", "A"), object_("CCt", "perpendicular", "AB", "C"),
        object_("H", "intersection", "ACt", "CCt"),
    ]
    coords = [measure(kind, name) for name in "GOH" for kind in ("x", "y")]
    scene("euler", "Centroid, circumcenter and orthocenter on the Euler line, OG/GH = 1/2",
          centers, coords + [measure("collinear", "O", "G", "H"), measure("distance", "O", "G"),
                             measure("distance", "G", "H"), measure("expression", expression="@8/@9")],
          [float(Fraction(-1, 3)), float(Fraction(-2, 3)), 0, -1, -1, 0, 1,
           sqrt(2)/3, 2*sqrt(2)/3, .5])

    circle = [point("O", 0, 0), point("P", 3, 4), object_("C", "circle", "O", "P")]
    scene("tangent", "The circle tangent at (3,4) has slope -3/4 and is normal to OP",
          circle + [object_("T", "tangent", "C", "P"), object_("R", "line", "O", "P")],
          [measure("slope", "T"), measure("slope", "R"), measure("expression", expression="@1*@2"),
           measure("circumference", "C"), measure("radius", "C")], [-.75, 4/3, -1, 10*pi, 5])
    scene("curve-tangent", "The tangent to y=x² at x=1.5 has slope 3",
          [point("P", 1.5, 2.25), object_("F", "function", expression="x^2", x=-4, y=4),
           object_("T", "tangent", "F", "P")], [measure("slope", "T")], [3])

    scene("function-pole", "Separate the two branches of 1/(x−0.001) across its off-grid pole",
          [object_("F", "function", expression="1/(x-0.001)", x=-6, y=6)], [],
          {"$poleBranches": [True, True, 0]})
    scene("function-cusp", "sqrt(x²) has no tangent at zero and has slope −1 at x=−1",
          [object_("F", "function", expression="sqrt(x^2)", x=-2, y=2),
           point("O", 0, 0), point("P", -1, 1), object_("T0", "tangent", "F", "O"),
           object_("T1", "tangent", "F", "P")], [measure("slope", "T1")],
          {"objects.3.kind": "undefined", "objects.4.kind": "line", "values.0": -1})

    poly = vertices + [object_("S", "polygon", "A", "B", "C"), object_("AB", "line", "A", "B"),
                       object_("V", "vector", "A", "C")]
    transforms = [object_("Rf", "reflect", "S", "AB"), object_("Cs", "central", "S", "C"),
                  object_("Tr", "translate", "S", "V"), object_("Rt", "rotate", "S", "A", value=61),
                  object_("Dl", "dilate", "S", "C", value=-1.5)]
    perimeter = 6 + sqrt(32) + sqrt(20)
    measures = [measure(kind, obj["id"]) for obj in transforms for kind in ("area", "perimeter")]
    scene("transforms", "Reflections, translation and rotation preserve area and length; dilation scales",
          poly + transforms, measures, [12, perimeter]*4 + [27, 1.5*perimeter])

    lens = [point("O", -1, 0), point("P", 1, 0), point("Q", 3, 0),
            object_("U", "circle", "O", "P"), object_("V", "circle", "P", "Q")]
    scene("lens", "Two radius-two disks with centers two units apart form a circular lens",
          lens + [object_("X", "intersection", "U", "V"),
                  object_("Y", "intersection", "U", "V", branch=1)],
          [measure("intersectionArea", "U", "V"), measure("distance", "X", "Y"),
           measure("x", "X"), measure("x", "Y")], [8*pi/3 - 2*sqrt(3), 2*sqrt(3), 0, 0])

    # The right rectangle covers exactly half of a radius-2 disk.
    # Its overlap with the shifted rectangle is a 1-by-4 strip.
    rectangles = [
        point("A", 0, -2), point("B", 3, -2), point("C", 3, 2), point("D", 0, 2),
        point("O", 0, 0), point("E", 2, 0), object_("K", "circle", "O", "E"),
        object_("S", "polygon", "A", "B", "C", "D"), object_("V", "vector", "O", "E"),
        object_("T", "translate", "S", "V"),
    ]
    scene("area-clipping", "Polygon-to-disk and polygon-to-polygon shaded areas",
          rectangles, [measure("intersectionArea", "S", "K"), measure("intersectionArea", "S", "T")],
          [2*pi, 4])

    primitives = [
        point("O", 0, 0), point("A", 2, 0), point("B", 0, 2),
        object_("Arc", "arc", "O", "A", "B"), object_("Hex", "regular", "O", "A", value=6),
        object_("C", "circle", "O", "A"), object_("L", "line", "O", "A"),
        object_("X", "intersection", "L", "C"), object_("Y", "intersection", "L", "C", branch=1),
        object_("Ray", "ray", "O", "A"), object_("P", "parallel", "Ray", "B"),
        object_("K", "angleBisector", "A", "O", "B"), object_("J", "attachedAngle", "A", "O", "B"),
    ]
    scene("primitives", "Quarter-circle arc length, regular hexagon, diameter and constructed directions",
          primitives, [measure("angle", "A", "O", "B"), measure("length", "Arc"),
                       measure("perimeter", "Hex"), measure("area", "Hex"),
                       measure("distance", "X", "Y"), measure("slope", "P"), measure("slope", "K")],
          [90, pi, 12, 6*sqrt(3), 4, 0, 1])

    scene("other-locks", "Drag D with AB congruent and parallel to CD",
          [point("A", -2, -1), point("B", 1, 0), point("C", -1, 1), point("D", 2, 2),
           object_("AB", "segment", "A", "B"), object_("CD", "segment", "C", "D")],
          [measure("slope", "AB"), measure("slope", "CD"), measure("expression", expression="@1-@2"),
           measure("length", "AB"), measure("length", "CD"), measure("expression", expression="@4-@5")],
          # The two slopes and individual lengths depend on the solver.
          {"values.2": 0, "values.5": 0}, constraints=[measure("congruent", "A", "B", "C", "D"),
                           measure("parallel", "A", "B", "C", "D")], drag=dict(id="D", x=3, y=3))

    scene("perpendicular-lock", "Dragging an endpoint preserves perpendicular line directions",
          [point("A", -2, -2), point("B", 0, 0), point("C", 1, 2), point("D", 3, 0),
           object_("L", "line", "A", "B"), object_("M", "line", "C", "D")],
          [measure("slope", "L"), measure("slope", "M"), measure("expression", expression="@1*@2")],
          {"values.2": -1}, constraints=[measure("perpendicular", "A", "B", "C", "D")],
          drag=dict(id="A", x=-3, y=-1))

    # Compare every sample of a dependent midpoint locus against the
    # parametrization M(t)=(1+1.5cos(2πt), -1+1.5sin(2πt)).
    circle_motion = [point("O", 1, -1), point("R", 4, -1), object_("K", "circle", "O", "R"),
                     object_("P", "attached", "K", value=.25), object_("M", "midpoint", "O", "P")]
    # F=(0,2), directrix y=0. Bisecting FP and intersecting the
    # perpendicular to the directrix at P constructs the equidistant point.
    parabola = [point("A", -3, 0), point("B", 3, 0), point("F", 0, 2),
                object_("AB", "segment", "A", "B"), object_("P", "attached", "AB", value=.25),
                object_("L", "perpendicular", "AB", "P"), object_("K", "perpendicularBisector", "F", "P"),
                object_("D", "intersection", "L", "K")]
    locked_parabola = [point("A", -3, 0), point("B", 3, 0), point("F", 0, 2), point("D", -2, 2),
                       object_("AB", "segment", "A", "B"), object_("E", "attached", "AB", value=1/6)]
    anchors = [measure(axis, vertex["id"], value=vertex[axis]) for vertex in locked_parabola[:3]
               for axis in ("x", "y")]
    relations = [measure("perpendicular", "A", "B", "D", "E"), measure("congruent", "D", "E", "D", "F")]
    for name, objects, trace, param in [
        ("circle", circle_motion, "M", lambda t: [1+1.5*cos(2*pi*t), -1+1.5*sin(2*pi*t)]),
        ("parabola", parabola, "D", lambda t: [-3+6*t, 1+(-3+6*t)**2/4]),
        ("parabola-locked", locked_parabola, "D", lambda t: [-3+6*t, 1+(-3+6*t)**2/4]),
        ("segment", [point("A", -2, -1), point("B", 4, 3), object_("S", "segment", "A", "B"),
                     object_("P", "attached", "S", value=.25)], "P", lambda t: [-2+6*t, -1+4*t]),
    ]:
        steps = 2 if name == "parabola-locked" else 9
        motion = dict(driver="E" if name == "parabola-locked" else "P", trace=trace, steps=steps)
        coords = [param(i/(steps-1)) for i in range(steps)]
        request = dict(objects=objects, measures=[measure("x", trace), measure("y", trace)], animation=motion)
        if name == "parabola-locked":
            request["constraints"] = anchors + relations
        checks = {"locus": coords, "rows": [[i/(steps-1), *xy] for i, xy in enumerate(coords)]}
        if name == "circle":
            checks.update({"curve.kind": "circle", "curve.radius": 1.5, "curve.points.0": [1, -1]})
        elif name == "segment":
            checks.update({"curve.kind": "segment", "curve.points": [coords[0], coords[-1]]})
        elif name.startswith("parabola"):
            # For the quadratic Bézier, B(1/2)=(0,1) forces the
            # control point to be (0,-1.25) between these endpoints.
            checks.update({"curve.kind": "quadratic", "curve.points": [[-3,3.25],[0,-1.25],[3,3.25]]})
        add("geo-locus-" + name, "Every locus point and recorded coordinate on a " + name + " path",
            "geometry.animate", request, checks, absolute="2e-8", rel="1e-10")


def pole_branches(paths):
    pole = .001
    left = right = False
    crossings = 0
    for branch in paths:
        if len(branch) < 2:
            continue
        xs = [p[0] for p in branch]
        left |= max(xs) < pole and min(xs) < -.5 and all(p[1] < 0 for p in branch)
        right |= min(xs) > pole and max(xs) > .5 and all(p[1] > 0 for p in branch)
        crossings += sum(min(a, b) <= pole <= max(a, b) for a, b in zip(xs, xs[1:]))
    return [left, right, crossings]


if __name__ == "__main__":
    # Native capture uses these same figures in the release WebView2.
    import json
    import sys
    figures = {}

    def collect(name, title, operation, request, checks, **tolerance):
        figures[name] = {"request": request, "checks": checks}

    add_geometry(collect)
    print(json.dumps(figures[sys.argv[1]], allow_nan=False))

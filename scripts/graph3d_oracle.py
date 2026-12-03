"""Independent exact incidences, surface identities, and cross-section checks."""

import math
from fractions import Fraction

import mpmath as mp


def add_graph3d(add):
    def case(name, operation, request, checks):
        add("3d-" + name, name.replace("-", " "), "graph3d." + operation, request, checks,
            absolute="2e-9", rel="2e-11")

    def line(p, d):
        return dict(kind="line", point=p, direction=d)

    def plane(n, d):
        return dict(kind="plane", normal=n, offset=d)

    def relation(name, first, second, classification, angle, distance=0, **geometry):
        case(name, "relate", dict(first=first, second=second),
             dict(classification=classification, angleDegrees=angle, distance=distance, **geometry))

    origin = [0, 0, 0]
    x_line = line(origin, [2, 0, 0])
    diagonal = dict(kind="linePoints", a=[0, -2, 1], b=[2, 0, 1])
    xy = dict(kind="planePoints", a=[1, 0, 0], b=[0, 2, 0], c=[-3, 1, 0])
    relation("lines-meet", line([0, 0, 1], [1, 0, 0]), diagonal, "INTERSECT", 45, point=[2, 0, 1])
    relation("lines-orthogonal", x_line, line([2, 5, 0], [0, -3, 0]), "ORTHOGONAL", 90, point=[2, 0, 0])
    relation("lines-skew", x_line, line([2, 7, 3], [0, -5, 0]), "SKEW LINES", 90, 3)
    # Cross product of (1,1,0) and (0,1,1) gives (1,-1,1).
    relation("lines-oblique-skew", line([1, 1, 1], [1, 1, 0]), line([4, 0, 2], [0, 1, 1]),
             "SKEW LINES", 60, 5/mp.sqrt(3))
    relation("lines-parallel", x_line, line([2, 3, 4], [-7, 0, 0]), "PARALLEL", 0, 5)
    relation("lines-coincident", x_line, line([7, 0, 0], [-9, 0, 0]), "COINCIDENT", 0)
    relation("lines-nearly-parallel", x_line, line([0, 1, 0], [1, 1e-18, 0]),
             "INTERSECT", mp.degrees(mp.atan(mp.mpf("1e-18"))), point=[-1e18, 0, 0])
    relation("parallel-offset-far-origin", x_line, line([1e16, 1, 0], [1, 0, 0]), "PARALLEL", 0, 1)
    # Solve n·(p+t*d)=offset exactly over Q. Evaluate the reference point before conversion.
    p, d, n, offset = [1, -2, 3], [2, 1, -1], [3, 2, 1], 11
    dot = lambda u, v: sum(a*b for a, b in zip(u, v))
    param = Fraction(offset - dot(n, p), dot(n, d))
    rational_point = [a + param*b for a, b in zip(p, d)]
    point = list(map(float, rational_point))
    angle = mp.degrees(mp.asin(abs(dot(n, d)) / mp.sqrt(dot(d, d)*dot(n, n))))
    relation("line-plane-rational-point", line(p, d), plane(n, offset), "INTERSECT", angle,
             point=point, exactPoint=list(map(str, rational_point)))
    relation("plane-line-reversed", plane(n, offset), line(p, d), "INTERSECT", angle, point=point)
    relation("line-plane-normal", line([3, -2, 5], [0, 0, -4]), xy, "ORTHOGONAL", 90, point=[3, -2, 0])
    relation("line-plane-parallel", line([0, 0, -5], [3, 1, 0]), xy, "PARALLEL", 0, 5)
    relation("line-on-plane", x_line, xy, "ON THE PLANE", 0)
    relation("planes-parallel", plane([0, 0, 4], 8), plane([0, 0, -5], 15), "PARALLEL", 0, 5)
    relation("planes-coincident", plane([1, 2, 3], 4), plane([-2, -4, -6], -8), "COINCIDENT", 0)
    relation("planes-perpendicular", plane([2, 0, 0], 1), plane([0, 3, 0], 2),
             "ORTHOGONAL", 90, **{"$lineResidual": 0, "$exactLine": True})
    relation("planes-oblique", plane([1, 2, 3], 4), plane([2, 0, 1], -1),
             "INTERSECT", mp.degrees(mp.acos(5/mp.sqrt(70))), **{"$lineResidual": 0})

    def section(name, obj, axis, value, expected, **settings):
        case(name, "slice", dict(objects=[obj], axis=axis, value=value, **settings),
             {"sections.0." + k if not k.startswith("$") else k: v for k, v in expected.items()})

    sphere = dict(kind="sphere", center=[1, -2, 3], radius=5)
    cylinder = dict(kind="cylinder", center=[-1, 1, 2], axis=[0, 3, 0], radius=2, height=6)
    cone = dict(kind="cone", apex=[1, -2, 0], axis=[2, 0, 0], radius=4, height=8)
    for axis, value, center, radius in [("x", -2, [-2, 3], 4), ("y", 2, [1, 3], 3), ("z", 3, [1, -2], 5)]:
        section("sphere-cross-" + axis, sphere, axis, value,
                dict(kind="circle", center=center, radius=radius, **{"$ringResidual": 0}))
    section("sphere-tangent", sphere, "z", 8, dict(kind="point", **{"$singlePoint": [1, -2]}))
    section("sphere-outside", sphere, "x", 7, dict(kind="empty", polylines=[]))
    section("cylinder-axial-cross", cylinder, "y", -1,
            dict(kind="circle", center=[-1, 2], radius=2, **{"$ringResidual": 0}))
    section("cylinder-beyond-end", cylinder, "y", 5, dict(kind="empty", polylines=[]))
    section("cone-axial-cross", cone, "x", 4,
            dict(kind="circle", center=[-2, 0], radius=1.5, **{"$ringResidual": 0}))
    section("cone-behind-apex", cone, "x", 0, dict(kind="empty", polylines=[]))
    # Axis (3,0,4)/5 intersects z=1 at x=3/4. The ellipse semiaxes are 5/2 and 2.
    tilted = dict(kind="cylinder", center=origin, axis=[3, 0, 4], radius=2, height=20)
    section("oblique-cylinder-ellipse", tilted, "z", 1, dict(kind="conic", **{"$tiltedEllipse": 0}))
    section("closed-cylinder-longitudinal", dict(kind="cylinder", center=origin, axis=[0,0,1], radius=2, height=6),
            "y", 0, dict(kind="conic", **{"$cappedOutline": 0}))
    section("closed-cone-longitudinal", dict(kind="cone", apex=origin, axis=[0,0,1], radius=2, height=4),
            "y", 0, dict(kind="conic", **{"$cappedOutline": 0}))
    revolve = dict(kind="revolveX", expression="x^2+1", range=[-2, 2])
    section("revolution-perpendicular-cross", revolve, "x", 1.5,
            dict(kind="circle", center=[0, 0], radius=3.25, **{"$ringResidual": 0}))
    section("plane-cross-line", plane([2, 3, -1], 6), "y", 1,
            dict(kind="line", **{"$planeCrossResidual": 0}))
    section("line-cross-point", line([1, 0, -2], [1, 2, 3]), "x", 2,
            dict(kind="point", **{"$singlePoint": [2, 1]}))
    section("cartesian-cross-x", dict(kind="explicit", z="x^2-y^2"), "x", 1.25,
            dict(kind="contour", **{"$saddleCrossResidual": 0}))
    section("off-grid-paraboloid-tangency", dict(kind="explicit", z="(x-0.125)^2+(y+0.25)^2"), "z", 0,
            dict(kind="point", method="analytic", **{"$singlePoint": [0.125,-0.25]}))
    # A tangency has no change of sign on either side. None of these extrema
    # land at a grid node; a sampled-edge sign search misses the entire section.
    torus = dict(kind="parametric", x="(3+cos(t))*cos(s)", y="(3+cos(t))*sin(s)", z="sin(t)",
                 sRange=[-4, 4], tRange=[-4, 4])
    section("parametric-torus-tangent", torus, "z", 1,
            dict(kind="contour", **{"$torusTangentRing": 0}))
    section("parametric-helix-tangent", dict(kind="parametric", x="cos(s)", y="sin(s)", z="s",
            sRange=[-1, 4]), "x", -1, dict(kind="point", method="analytic", **{"$singlePoint": [0, +mp.pi]}))
    section("revolution-tangent-generator", dict(kind="revolveX", expression="1", range=[-2, 2]),
            "y", -1, dict(kind="segment", method="analytic", **{"$revolutionGenerator": 0}), resolution=7)
    section("vertical-cross-pole", dict(kind="explicit", z="1/(y-0.1)"), "x", 0,
            dict(kind="contour", **{"$poleBranches": 0}))
    section("no-contour-at-resolution", dict(kind="parametric", x="s", y="t", z="exp(sin(s)+cos(t))",
            sRange=[-1, 1], tRange=[-1, 1]), "z", -2,
            dict(kind="unresolved", method="sampled", polylines=[]), resolution=9)

    def trace(name, obj, s, t, pt, field="point"):
        case(name, "trace", dict(object=obj, s=s, **({} if t is None else {"t": t})), {field: pt})

    for label, formula, s, t, z in [
        ("saddle", "x^2-y^2", -1.75, 2.5, -3.1875),
        ("paraboloid", "x^2+2*y^2", 1.25, -1.5, 6.0625),
        ("wave", "sin(x)*cos(y)", 2, -1, mp.sin(2)*mp.cos(1)),
    ]:
        trace(label, dict(kind="explicit", z=formula), s, t, [s, t, z])
    trace("torus", torus, 1.5, -0.75, [(3+mp.cos(-0.75))*mp.cos(1.5), (3+mp.cos(-0.75))*mp.sin(1.5), mp.sin(-0.75)])
    trace("helix", dict(kind="parametric", x="2*cos(s)", y="2*sin(s)", z="s/3", sRange=[-5, 5]),
          -3, None, [2*mp.cos(-3), 2*mp.sin(-3), -1])
    trace("revolve-x", dict(kind="revolveX", expression="x^2+1", range=[-2, 2]), -1.5, 0.75,
          [-1.5, 3.25], "$axialRadius")
    trace("revolve-y", dict(kind="revolveY", expression="1+y/2", range=[-2, 2]), -1.5, 0.75,
          [-1.5, 0.25], "$axialRadius")
    # Scene meshes must cover the domain in two independent directions and lie on each surface.
    case("three-object-scene", "scene", dict(objects=[dict(kind="explicit", z="x*y"),
         plane([0, 0, 1], 1), sphere], extent=5, resolution=16), {"$sceneResiduals": [0, 0, 0]})


def project_graph3d(case, path, result):
    if path == "$torusTangentRing":
        # sin(t)=1 forces t=pi/2 within [-4,4], leaving x²+y²=9. s covers
        # more than a full turn. Inspect the entire contour, including arc coverage.
        paths = result["sections"][0]["polylines"]
        pts = [p for curve in paths for p in curve]
        if len(pts) < 10:
            raise ValueError("missing tangent circle")
        angles = sorted(math.atan2(y,x) % math.tau for x,y in pts)
        if max(b-a for a,b in zip(angles, angles[1:]+[angles[0]+math.tau])) > math.pi/4:
            raise ValueError("missing arc on the torus tangent circle")
        return max(abs(math.hypot(x,y)-3) for x,y in pts)
    if path == "$revolutionGenerator":
        curve, = result["sections"][0]["polylines"]
        if len(curve) < 2:
            raise ValueError("missing cylinder generator")
        # A cylinder of radius 1 touches y=-1 at z=0 for every x in [-2,2].
        observed = sorted([curve[0],curve[-1]])
        return max([math.dist(p,q) for p,q in zip(observed,[[-2,0],[2,0]])] +
                   [max(0,abs(x)-2,abs(z)) for x,z in curve])
    if path == "$poleBranches":
        paths = result["sections"][0]["polylines"]
        if len(paths) < 2:
            raise ValueError("the plotted curve must break at y=0.1")
        points = [p for curve in paths for p in curve]
        for curve in paths:
            if any(min(a[0],b[0]) <= 0.1 <= max(a[0],b[0]) for a,b in zip(curve,curve[1:])):
                raise ValueError("a plotted segment crosses the pole")
        if not points or min(p[0] for p in points) != -5 or max(p[0] for p in points) != 5:
            raise ValueError("missing part of the sampling domain")
        return max(abs(z*(y-0.1)-1) for y,z in points)
    if path == "$exactLine":
        line = result["line"]
        point = list(map(Fraction,line["exactPoint"]))
        direction = list(map(Fraction,line["exactDirection"]))
        if len(point) != 3 or len(direction) != 3 or not any(direction):
            return False
        for plane in [case["req"]["first"], case["req"]["second"]]:
            if sum(x*y for x,y in zip(plane["normal"],point)) != plane["offset"]:
                return False
            if sum(x*y for x,y in zip(plane["normal"],direction)) != 0:
                return False
        return True
    if path == "$cappedOutline":
        curve, = result["sections"][0]["polylines"]
        cone = case["req"]["objects"][0]["kind"] == "cone"
        lo, hi = (0, 4) if cone else (-3, 3)
        perimeter = 4+2*math.sqrt(20) if cone else 20
        total = sum(math.dist(p, q) for p, q in zip(curve, curve[1:]))
        residuals = [abs(total-perimeter), math.dist(curve[0],curve[-1])]
        for x, z in curve:
            r = z/2 if cone else 2
            residuals.extend([max(0, abs(x)-r, z-hi, lo-z), min(abs(abs(x)-r), abs(z-hi), abs(z-lo))])
        return max(residuals)
    if path == "$planeCrossResidual":
        # At y=1, z=2x-3. In the plotted square [-5,5]^2 its endpoints
        # are (-1,-5) and (4,5), independent of the line parameterization.
        curve, = result["sections"][0]["polylines"]
        if len(curve) != 2:
            raise ValueError("line segment must have exactly two endpoints")
        return max(math.dist(p, q) for p, q in zip(sorted(curve), [[-1, -5], [4, 5]]))
    if path == "$saddleCrossResidual":
        curve, = result["sections"][0]["polylines"]
        if len(curve) < 8 or min(y for y, _ in curve) != -5 or max(y for y, _ in curve) != 5:
            raise ValueError("missing Cartesian slice domain")
        return max(abs(z - (1.25**2-y**2)) for y, z in curve)
    if path == "$tiltedEllipse":
        section = result["sections"][0]
        a,b,c,d,e,f = section["coefficients"]
        if not a:
            raise ValueError("degenerate conic equation")
        # Divide by A to make scaling immaterial. 16u²+25v²-24u-91=0.
        residuals = [abs(i/a-j/16) for i,j in zip([a,b,c,d,e,f],[16,0,25,-24,0,-91])]
        curve, = section["polylines"]
        if len(curve) < 9 or math.dist(curve[0], curve[-1]) > 1e-8:
            raise ValueError("missing complete ellipse")
        coords = [((x-0.75)/2.5, y/2) for x, y in curve]
        turns = [math.atan2(a*d-b*c, a*c+b*d) for (a,b), (c,d) in zip(coords, coords[1:])]
        if abs(abs(sum(turns))-math.tau) > 1e-8 or max(map(abs, turns)) > math.pi/3:
            raise ValueError("ellipse does not cover one circuit")
        return max(residuals + [abs(math.hypot(*p)-1) for p in coords])
    if path == "$lineResidual":
        point, direction = result["line"]["point"], result["line"]["direction"]
        norm = math.hypot(*direction)
        if norm == 0:
            raise ValueError("zero direction in intersection line")
        residuals = []
        for plane in [case["req"]["first"], case["req"]["second"]]:
            n = plane["normal"]
            residuals.extend([abs(sum(a*b for a, b in zip(n, point)) - plane["offset"]),
                              abs(sum(a*b for a, b in zip(n, direction))) / norm])
        return max(residuals)
    if path == "$singlePoint":
        points = [p for path_ in result["sections"][0]["polylines"] for p in path_]
        if not points or not all(p == points[0] for p in points):
            raise ValueError("expected a single geometric point")
        return points[0]
    if path == "$ringResidual":
        section = result["sections"][0]
        checks = case["checks"]
        center, radius = checks["sections.0.center"], checks["sections.0.radius"]
        paths = section["polylines"]
        if len(paths) != 1 or len(paths[0]) < 9 or math.dist(paths[0][0], paths[0][-1]) > 1e-9:
            raise ValueError("expected one closed contour")
        offsets = [(x-center[0], y-center[1]) for x, y in paths[0]]
        # Reject missing arcs, stray segments or a repeated point on the circle.
        turns = [math.atan2(a*d-b*c, a*c+b*d) for (a,b), (c,d) in zip(offsets, offsets[1:])]
        if max(map(abs, turns)) > math.pi/3 or abs(abs(sum(turns))-math.tau) > 1e-8:
            raise ValueError("the contour does not wind once around the circle")
        return max(abs(math.hypot(*p)-radius) for p in offsets)
    if path == "$axialRadius":
        x, y, z = result["point"]
        return [x, math.hypot(y, z)] if case["req"]["object"]["kind"] == "revolveX" else [y, math.hypot(x, z)]
    if path == "$sceneResiduals":
        if len(result["meshes"]) != 3:
            raise ValueError("three meshes expected")
        residuals = []
        for i, mesh in enumerate(result["meshes"]):
            pts = mesh["points"]
            if mesh["rows"] * mesh["cols"] != len(pts) or min(mesh["rows"], mesh["cols"]) < 4:
                raise ValueError("missing samples")
            pts = [p for p in pts if p is not None]
            if len(pts) < 12 or any(max(p[j] for p in pts)-min(p[j] for p in pts) < 1 for j in [0, 1]):
                raise ValueError("mesh collapsed")
            equations = [lambda x,y,z: z-x*y, lambda x,y,z: z-1,
                         lambda x,y,z: (x-1)**2+(y+2)**2+(z-3)**2-25]
            residuals.append(max(abs(equations[i](*p)) for p in pts))
        return residuals
    raise ValueError("unknown 3D projection " + path)

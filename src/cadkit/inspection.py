"""Bounded review geometry and fit probes on native shapes."""

from math import isfinite

import cadquery as cq
from OCP.BRepAlgoAPI import BRepAlgoAPI_Section
from OCP.BRepExtrema import BRepExtrema_DistShapeShape
from OCP.gp import gp_Dir, gp_Pln, gp_Pnt

from .geometry import Mesh


def drawing(
    models, components, ids, *, plane="XY", mode="section", offset=0, tolerance=0.05
):
    axes = {"XY": (0, 1, 2), "XZ": (0, 2, 1), "YZ": (1, 2, 0)}
    if plane not in axes or mode not in {"section", "projection"}:
        raise ValueError("Choose XY, XZ or YZ and section or projection")
    if not isfinite(offset) or not isfinite(tolerance) or not 0.001 <= tolerance <= 1:
        raise ValueError("Use a finite offset and tolerance between 0.001 and 1 mm")
    if not ids or len(ids) > 100 or len(set(ids)) != len(ids):
        raise ValueError("Choose 1 to 100 distinct components")
    if any(id not in models for id in ids):
        raise ValueError("Unknown component selection")
    if any(isinstance(models[id], Mesh) for id in ids):
        raise ValueError(
            "2D review requires native shapes; use measure for mesh clearance"
        )
    u, v, normal = axes[plane]
    origin, direction = [0.0, 0.0, 0.0], [0.0, 0.0, 0.0]
    origin[normal], direction[normal] = offset, 1
    cut_plane = gp_Pln(gp_Pnt(*origin), gp_Dir(*direction))
    items, count = [], 0
    for id in ids:
        model = models[id]
        if mode == "section":
            section = BRepAlgoAPI_Section(model.wrapped, cut_plane, False)
            section.Build()
            if not section.IsDone():
                raise ValueError(f"Could not section {id}")
            model = cq.Shape.cast(section.Shape())
        lines = []
        for edge in model.Edges():
            points, _ = edge.sample(float(tolerance))
            if edge.IsClosed() and points:
                points.append(points[0])
            line = [[p.toTuple()[u], p.toTuple()[v]] for p in points]
            if len(line) < 2 or all(p == line[0] for p in line):
                continue
            count += len(line)
            if count > 100_000:
                raise ValueError(
                    "2D review exceeds 100000 points; select fewer components or increase tolerance"
                )
            lines.append(line)
        metadata = components[id]
        items.append({"id": id, "name": metadata["name"], "lines": lines})
    points = [p for item in items for line in item["lines"] for p in line]
    bounds = (
        [
            [min(p[a] for p in points) for a in (0, 1)],
            [max(p[a] for p in points) for a in (0, 1)],
        ]
        if points
        else None
    )
    return {
        "mode": mode,
        "plane": plane,
        "offset_mm": offset,
        "units": "mm",
        "axes": ["XYZ"[u], "XYZ"[v]],
        "normal_axis": "XYZ"[normal],
        "tolerance_mm": tolerance,
        "bounds": bounds,
        "components": items,
        "frame": "installed",
        "method": "native-section" if mode == "section" else "native-edges",
        "limitations": "Sampled curves; projection includes hidden edges. Use native measurements and mechanical checks to establish fit.",
    }


def native_distance(a, b):
    result = BRepExtrema_DistShapeShape(a.wrapped, b.wrapped)
    result.Perform()
    if not result.IsDone() or result.NbSolution() == 0:
        raise ValueError("OpenCascade could not calculate a distance")
    minimum = result.Value()
    points = [
        list(p.Coord())
        for p in (result.PointOnShape1(1), result.PointOnShape2(1))
    ]
    return minimum, points


def _probe_pair(moving, obstacle):
    # DistShapeShape alone cannot distinguish contact from penetration.
    # Report raw common volume, including overlaps allowed by an Interface.
    gap, points = native_distance(moving, obstacle)
    volume = 0.0
    box = None
    if gap <= 1e-7:
        common = moving.intersect(obstacle)
        if not common.isValid():
            raise ValueError("OpenCascade returned an invalid intersection")
        volume = sum(abs(s.Volume()) for s in common.Solids())
        if volume > 1e-5:
            bb = common.BoundingBox()
            box = [[bb.xmin, bb.ymin, bb.zmin], [bb.xmax, bb.ymax, bb.zmax]]
    return {
        "kind": "overlap" if box else "contact" if gap <= 1e-7 else "gap",
        "gap_mm": gap,
        "overlap_mm3": volume,
        "points": points if not box else None,
        "bounds": box,
    }


def probe_fit(models, metadata, ids, travel=None, steps=8):
    """Compare one occurrence against explicit obstacles at discrete world offsets."""
    if not 2 <= len(ids) <= 17 or len(set(ids)) != len(ids):
        raise ValueError("Choose one moving component and 1 to 16 distinct obstacles")
    if type(steps) is not int or not 1 <= steps <= 20:
        raise ValueError("Choose 1 to 20 steps")
    if travel is not None and (len(travel) != 3 or not all(map(isfinite, travel)) or not any(travel)):
        raise ValueError("Supply a finite nonzero travel vector in world mm")
    count = 1 if travel is None else steps + 1
    if count * (len(ids) - 1) > 64:
        raise ValueError("Limit the probe to 64 pair samples. Reduce obstacles or steps.")
    envelopes = []
    for path in ids:
        if path not in models:
            raise ValueError(f"Unknown component: {path}")
        model = models[path]
        if isinstance(model, Mesh) or not model.Solids():
            raise ValueError(f"Fit probes require native solids: {path}")
        data = metadata[path]["metadata"]
        if data.get("representation") == "envelope" or data.get("spec", {}).get("representation") == "envelope":
            envelopes.append(path)

    def rank(pair):
        return -pair["overlap_mm3"], pair["gap_mm"]

    samples = []
    for index in range(count):
        offset = [v * index / steps for v in travel] if travel else [0, 0, 0]
        model = models[ids[0]]
        moving = model.translate(tuple(offset)) if index else model
        pairs = [{"id": path, **_probe_pair(moving, models[path])} for path in ids[1:]]
        samples.append({"offset": offset, "pairs": sorted(pairs, key=rank)})
    worst = min(range(count), key=lambda i: rank(samples[i]["pairs"][0]))
    return {"ids": ids, "samples": samples, "worst": worst, "envelope_ids": envelopes,
            "scope": "sampled translations only" if travel else "installed",
            "gap_tolerance_mm": 1e-7, "overlap_tolerance_mm3": 1e-5}

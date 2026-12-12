"""Revision-local references to installed native topology, in world millimetres."""

import inspect
from functools import partial
from math import acos, degrees, dist, isfinite

import cadquery as cq
from OCP.Bnd import Bnd_Box
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.BRepBndLib import BRepBndLib

from .design.frames import Frame, PolarPattern
from .geometry import Mesh
from .inspection import native_distance
from .inserts import pocket_data


def _source(project, info):
    part = next((p for p in project.parts if p.name == info["part"]), None)
    if part is None:
        return None
    builder = getattr(getattr(part, "definition", None), "body", part.builder)
    while isinstance(builder, partial):
        builder = builder.func
    try:
        return {
            "file": inspect.getsourcefile(builder),
            "line": inspect.getsourcelines(builder)[1],
            "symbol": builder.__qualname__,
        }
    except (TypeError, OSError, AttributeError):
        return None


def _sites(info, record):
    """Identify matching declared axes and diameters, never infer CSG history."""
    data = info["metadata"]
    if "design_frame" not in data or "design" not in data or "axis" not in record:
        return []
    installed = Frame(**data["design_frame"]).location
    matches = []
    for name, feature in data["design"].get("features", {}).items():
        insert = pocket_data(feature)
        sign = 1
        if insert:
            pocket, _, pattern, sign = insert
            feature = dict(feature, diameter=pocket["diameter"], depth=pocket["depth"],
                           pattern=pattern, recess=pocket.get("entry", {}))
        if "frame" not in feature or "depth" not in feature:
            continue
        diameters = [
            feature.get("diameter"),
            feature.get("pilot_diameter"),
            feature.get("recess", {}).get("diameter"),
        ]
        if not any(d and abs(d - 2 * record["radius_mm"]) < 1e-5 for d in diameters):
            continue
        plane = (installed * Frame(**feature["frame"]).location).plane
        if abs(plane.zDir.dot(cq.Vector(*record["axis"]))) < 1 - 1e-7:
            continue
        pattern = feature.get("pattern") or {}
        sites = (
            PolarPattern(pattern["radius"], pattern["angles"]).points
            if pattern.get("kind") == "polar"
            else pattern.get("points", [])
        )
        for index, (x, y) in enumerate(sites):
            origin = plane.toWorldCoords((x, y, 0))
            delta = cq.Vector(*record["axis_point"]) - origin
            if (
                delta.cross(plane.zDir).Length < 1e-5
                and -1e-5 <= sign * delta.dot(plane.zDir) <= feature["depth"] + 1e-5
            ):
                matches.append({"name": name, "site": index, "origin": origin.toTuple()})
    return matches


def _cylinder(face):
    # A trimmed surface may wrap the cylinder. The adaptor resolves its
    # basis surface and applies the installed face's location.
    return BRepAdaptor_Surface(face.wrapped).Cylinder()


def _record(item, ref, info, near=None):
    center = item.Center()
    data = dict(ref=ref, part=info["part"], type=item.geomType(), center=center.toTuple())
    if near is not None:
        data["point"] = near
    if ref["kind"] == "face":
        data["area_mm2"] = item.Area()
        if near is not None or data["type"] == "PLANE":
            data["normal"] = item.normalAt(
                cq.Vector(*near) if near is not None else center
            ).toTuple()
        if data["type"] == "CYLINDER":
            surface = _cylinder(item)
            axis = surface.Axis()
            vector = cq.Vector(*axis.Direction().Coord())
            origin = cq.Vector(*axis.Location().Coord())
            data.update(
                radius_mm=surface.Radius(),
                axis=vector.toTuple(),
                axis_point=(origin + vector * (center - origin).dot(vector)).toTuple(),
            )
    else:
        data.update(
            length_mm=item.Length(), ends=[item.startPoint().toTuple(), item.endPoint().toTuple()]
        )
        if data["type"] == "CIRCLE":
            circle = item._geomAdaptor().Circle()
            data.update(
                radius_mm=circle.Radius(),
                axis=circle.Axis().Direction().Coord(),
                axis_point=circle.Location().Coord(),
            )
    if "axis" in data:
        data["feature_matches"] = _sites(info, data)
    return data


def _outline(item):
    lines = []
    budget = 4096
    for edge in item.Edges():
        count = 2 if edge.geomType() == "LINE" else 64
        if budget < count + 1:
            raise ValueError("Too many edges to highlight. Choose a smaller feature.")
        points, _ = edge.sample(count)
        if edge.IsClosed() and points:
            points.append(points[0])
        lines.append([point.toTuple() for point in points])
        budget -= len(points)
    return lines


def _items(session, id, kind):
    if id not in session.models or kind not in ("edge", "face"):
        raise ValueError("Select a component and choose face or edge")
    model = session.models[id]
    if isinstance(model, Mesh):
        raise ValueError("Face and edge references require native geometry")
    return model.Faces() if kind == "face" else model.Edges()


def query(session, id, kind, geometry=None, radius=None, offset=0, limit=25):
    if not 1 <= limit <= 100 or offset < 0:
        raise ValueError("Use a nonnegative offset and 1 to 100 results")
    items = _items(session, id, kind)
    results, total = [], 0
    for index, item in enumerate(items):
        if geometry and item.geomType() != geometry.upper():
            continue
        if radius is not None:
            if item.geomType() not in ("CIRCLE", "CYLINDER"):
                continue
            actual = item.radius() if kind == "edge" else _cylinder(item).Radius()
            if abs(actual - radius) > 1e-5:
                continue
        if offset <= total < offset + limit:
            results.append(_record(item, dict(id=id, kind=kind, index=index), session.metadata[id]))
        total += 1
    return {
        "entities": results,
        "total": total,
        "source": _source(session.project, session.metadata[id]),
    }


def _nearest(items, near):
    # A conservative box is a lower bound. Avoid running a native distance
    # against every edge on a complex part, without depending on mesh order.
    vertex = cq.Vertex.makeVertex(*near)
    point = Bnd_Box()
    point.Update(*near)
    candidates = []
    for index, item in enumerate(items):
        box = Bnd_Box()
        BRepBndLib.Add_s(item.wrapped, box, False)
        candidates.append((box.Distance(point) if not box.IsVoid() else 0, index))
    best = (float("inf"), -1, None)
    for lower, index in sorted(candidates):
        if lower > best[0] + 1e-7:
            break
        gap, pair = native_distance(vertex, items[index])
        best = min(best, (gap, index, pair[1]))
    return best[1:]


def site_pitch(models, metadata, ids, sites):
    """Resolve each declared site against this build's cylindrical surfaces."""
    axes = []
    targets = []
    for id, site in zip(ids, sites):
        model = models.get(id)
        if model is None or isinstance(model, Mesh):
            raise ValueError(f"Missing native geometry: {id}")
        info = metadata[id]
        if info["metadata"].get("representation") == "envelope":
            raise ValueError("Envelope geometry")
        matches = []
        for index, face in enumerate(model.Faces()):
            if face.geomType() != "CYLINDER":
                continue
            record = _record(face, dict(id=id, kind="face", index=index), info)
            if any(
                m["name"] == site["name"] and m["site"] == site["site"]
                for m in record["feature_matches"]
            ):
                if len(record["feature_matches"]) != 1:
                    raise ValueError(f"Ambiguous site on {id}")
                matches.append(record)
        if not matches:
            raise ValueError(f"No matching cylinder for {id} {site['name']}[{site['site']}]")
        # Split faces and coaxial counterbores share the same measured axis.
        first = matches[0]
        axis, origin = cq.Vector(*first["axis"]), cq.Vector(*first["axis_point"])
        for other in matches[1:]:
            if (
                axis.cross(cq.Vector(*other["axis"])).Length > 1e-7
                or (cq.Vector(*other["axis_point"]) - origin).cross(axis).Length > 1e-5
            ):
                raise ValueError(f"Ambiguous axis on {id}")
        axes.append((axis, origin))
        targets.append(first["ref"])
    (u, a), (v, b) = axes
    if u.cross(v).Length > 1e-7:
        raise ValueError("Hole axes are no longer parallel")
    return (b - a).cross(u).Length, targets


def resolve(session, targets):
    if not 1 <= len(targets) <= 2:
        raise ValueError("Select one or two faces or edges")
    shapes, entities = [], []
    for target in targets:
        id, kind = target["id"], target["kind"]
        items = _items(session, id, kind)
        index, near = target.get("index"), target.get("near")
        if (near is None) == (index is None):
            raise ValueError("Specify either index or near")
        point = None
        if near is not None:
            if len(near) != 3 or not all(map(isfinite, near)) or not items:
                raise ValueError("Choose a finite point on native geometry")
            index, point = _nearest(items, near)
        if type(index) is not int or not 0 <= index < len(items):
            raise ValueError("Unknown topology index for this revision")
        item = items[index]
        ref = dict(id=id, kind=kind, index=index)
        info = session.metadata[id]
        entities.append(
            {
                **_record(item, ref, info, point),
                "source": _source(session.project, info),
                "outline": _outline(item),
            }
        )
        shapes.append(item)
    result = {"entities": entities}
    if len(entities) == 2:
        a, b = entities
        gap, points = native_distance(*shapes)
        result.update(
            minimum_mm=gap, points=points, center_distance_mm=dist(a["center"], b["center"])
        )
        if "axis" in a and "axis" in b:
            u, v = cq.Vector(*a["axis"]), cq.Vector(*b["axis"])
            delta = cq.Vector(*b["axis_point"]) - cq.Vector(*a["axis_point"])
            result["axis_angle_deg"] = degrees(acos(min(1, abs(u.dot(v)))))
            if u.cross(v).Length < 1e-7:
                result["axis_distance_mm"] = delta.cross(u).Length
        if a["type"] == b["type"] == "PLANE":
            u, v = cq.Vector(*a["normal"]), cq.Vector(*b["normal"])
            if u.cross(v).Length < 1e-7:
                result["offset_along_normal_mm"] = (
                    cq.Vector(*b["center"]) - cq.Vector(*a["center"])
                ).dot(u)
    return result

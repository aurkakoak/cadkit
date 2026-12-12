"""Cold entry and installed dimensions of declared heat-set pockets, in mm."""
from math import isfinite

from .design.frames import positive

_EPS = 1e-7


def assess(pocket, insert, *, pilot_diameter=None, pilot_length=None, undersize=0, clearance=0):
    """Compare a cylindrical pilot with every step it must traverse before heating.

    Undersize is CAD diameter minus printed diameter. It is applied once to
    both diameters. A start needs positive clearance even with a zero target.
    Only the entry may grow; never silently loosen the deeper bore.
    """
    if not isfinite(undersize) or not isfinite(clearance) or clearance < 0:
        raise ValueError("Use a finite diameter correction and nonnegative target clearance")
    if (pilot_diameter is None) != (pilot_length is None):
        raise ValueError("Supply both pilot diameter and pilot length")
    insert = insert or {}
    profile = insert.get("insert_profile", {})
    override = pilot_diameter is not None
    if not override:
        pilot_diameter = profile.get("pilot_diameter_mm")
        pilot_length = profile.get("pilot_length_mm")
    outer = profile.get("outer_diameter_mm", pocket.get("insert_outer_diameter"))
    length = insert.get("length_mm")
    entry = pocket.get("entry") or {}
    bore = pocket["diameter"] - undersize
    positive(bore, "Predicted bore")
    mouth = entry.get("diameter", pocket["diameter"]) - undersize
    depth = entry.get("depth", 0)
    gap = free = suggested = None
    problems = []
    unknown = []
    if length is None:
        unknown.append("insert_length")
    elif pocket["depth"] < length:
        problems.append("shallow_pocket")
    if outer is None:
        unknown.append("outer_diameter")
    elif bore >= outer - _EPS:
        problems.append("loose_bore")
    if pilot_diameter is None:
        unknown.append("pilot")
    else:
        positive(pilot_diameter, "Pilot diameter")
        positive(pilot_length, "Pilot length")
        if (outer is not None and pilot_diameter >= outer) or (length is not None and pilot_length >= length):
            raise ValueError("Pilot must be narrower and shorter than the insert")
        gap = (mouth if depth >= pilot_length - _EPS else bore) - pilot_diameter
        free = (pilot_length if bore > pilot_diameter + _EPS else
                min(depth, pilot_length) if mouth > pilot_diameter + _EPS else 0)
        if gap <= _EPS or gap + _EPS < clearance:
            problems.append("pilot_blocked" if gap <= _EPS else "low_clearance")
            diameter = round(max(mouth, pilot_diameter + clearance) + undersize, 9)
            if (clearance > _EPS and outer is not None and length is not None
                    and diameter < outer and diameter - undersize < outer
                    and max(depth, pilot_length) < min(pocket["depth"], length-pilot_length)):
                suggested = dict(diameter=diameter, depth=max(depth, pilot_length))
        if length is not None and depth >= length - pilot_length - _EPS and outer is not None and mouth >= outer:
            problems.append("no_knurl_contact")
    return {
        "status": "fail" if problems else "unverified" if unknown else "pass",
        "problems": problems, "missing": unknown, "pilot_override": override,
        "pilot_diameter_mm": pilot_diameter, "pilot_length_mm": pilot_length,
        "outer_diameter_mm": outer, "length_mm": length, "bore_mm": bore,
        "mouth_mm": mouth, "entry_depth_mm": depth,
        "start_clearance_mm": gap, "free_start_mm": free,
        "body_interference_mm": outer - bore if outer is not None else None,
        "bottom_clearance_mm": pocket["depth"] - length if length is not None else None,
        "suggested_entry": suggested,
    }


def pocket_data(feature):
    """Normalize standalone and mount roles while retaining local pattern handedness."""
    if feature.get("kind") in {"insert-pocket", "insert-boss"}:
        return feature, feature.get("insert"), feature["pattern"], 1
    if feature.get("kind") == "insert-mount-role" and feature.get("role") == "insert":
        mount = feature["mount"]
        return mount["pocket"], mount["insert"], mount["pattern"], -1
    return None


def _sites(data, feature, pattern, sign):
    from .design.frames import Frame, PolarPattern
    frame = Frame(**data["design_frame"]).location * Frame(**feature["frame"]).location
    plane = frame.plane
    points = (PolarPattern(pattern["radius"], pattern["angles"]).points
              if pattern["kind"] == "polar" else pattern["points"])
    axis = (plane.zDir * sign).toTuple()
    return [{"site": i, "origin": plane.toWorldCoords((x, y, 0)).toTuple(), "axis": axis}
            for i, (x, y) in enumerate(points)]


def _probe(model, sites, fit):
    """Test the entire pilot cylinder at the cold start, never the hot knurl."""
    import cadquery as cq
    if not isinstance(model, cq.Shape) or not model.Solids() or not model.isValid():
        return "unverified"
    blocked = False
    for site in sites:
        gauge = cq.Solid.makeCylinder(fit["pilot_diameter_mm"]/2, fit["pilot_length_mm"],
                                     site["origin"], site["axis"])
        overlap = abs(model.intersect(gauge).Volume())
        site["pilot_overlap_mm3"] = overlap
        if overlap > 1e-6:
            site["status"] = "fail"
            blocked = True
    return "fail" if blocked else "pass"


def inspect_inserts(metadata, *, models=None, id=None, feature=None,
                    entry_diameter=None, entry_depth=None, trial_bore=None, **options):
    """Report one row per installed receiving feature, with world-space start sites."""
    if id is not None and id not in metadata:
        raise ValueError(f"Unknown component: {id}")
    if feature is not None and id is None:
        raise ValueError("Select a component before filtering by feature")
    if (entry_diameter is None) != (entry_depth is None):
        raise ValueError("Supply both trial entry diameter and depth")
    if entry_diameter is not None and trial_bore is not None:
        raise ValueError("Choose a trial bore or a stepped entry")
    if (entry_diameter is not None or trial_bore is not None) and feature is None:
        raise ValueError("Select a receiving feature for a trial")
    rows = []
    for path, info in metadata.items():
        if id is not None and path != id:
            continue
        data = info["metadata"]
        design = data.get("design", {})
        if "design_frame" not in data or not isinstance(design, dict):
            continue
        for name, declaration in design.get("features", {}).items():
            if feature is not None and name != feature:
                continue
            values = pocket_data(declaration)
            if values is None:
                continue
            pocket, spec, pattern, sign = values
            fit = assess(pocket, spec, **options)
            sites = _sites(data, declaration, pattern, sign)
            supplied = declaration.get("supplied", False)
            if supplied or data.get("representation") == "envelope":
                fit["missing"].append("machined_geometry")
                fit["status"] = "unverified"
                fit["suggested_entry"] = None
            for site in sites:
                site["status"] = fit["status"]
            if models is not None:
                fit["native_status"] = "unverified"
                if fit["pilot_diameter_mm"] is not None and "machined_geometry" not in fit["missing"]:
                    fit["native_status"] = _probe(models[path], sites, fit)
                    if fit["native_status"] == "fail":
                        fit["status"] = "fail"
                        fit["problems"].append("native_obstruction")
                    elif fit["native_status"] == "unverified" and fit["status"] == "pass":
                        fit["status"] = "unverified"
                        for site in sites:
                            site["status"] = "unverified"
            row = dict(id=path, part=info["part"], feature=name, sites=sites,
                       thread=(spec or {}).get("size"), spec_id=(spec or {}).get("id"),
                       pocket={k: pocket[k] for k in ("diameter", "depth", "entry") if k in pocket},
                       fit=fit)
            if entry_diameter is not None or trial_bore is not None:
                from .design.mounts import InsertPocket, Counterbore
                entry = Counterbore(entry_diameter, entry_depth) if trial_bore is None else None
                trial = InsertPocket(pocket["diameter"] if entry else trial_bore, pocket["depth"],
                                     pocket.get("insert_outer_diameter"), entry=entry)
                if (declaration["kind"] == "insert-boss"
                        and (trial.entry or trial).diameter >= declaration["outer_diameter"]):
                    raise ValueError("Trial must leave a positive boss wall")
                row["trial"] = {"pocket": trial.describe(),
                                "fit": assess(trial.describe(), spec, **options)}
            rows.append(row)
    if feature is not None and not rows:
        raise ValueError(f"No insert receiver named {feature} on {id}")
    if options.get("pilot_diameter") is not None and len({r["spec_id"] for r in rows}) > 1:
        raise ValueError("Select a single insert specification before overriding pilot dimensions")
    counts = {s: sum(site["status"] == s for row in rows for site in row["sites"])
              for s in ("pass", "fail", "unverified")}
    return {"scope": "Cold pilot entry and nominal bore interference only",
            "counts": counts, "receivers": rows}


def insert_coupon(pocket, diameters, *, entry_depth=None, floor=1.6):
    """Make a printable, engraved test strip of straight bores or stepped entries.

    Args:
        pocket (cadkit.InsertPocket): Straight pocket providing the common bore diameter and depth.
        diameters (Iterable[float]): Two to twelve different entry diameters in mm, in print order.
            Include the bore diameter for a straight control. Labels resolve 0.01 mm.
        entry_depth (float | None): Depth in mm of each enlarged entry, measured from the top.
            Omit to vary the entire bore instead, keeping the same blind floor.
        floor (float): Solid floor thickness below the blind bores in mm.

    Returns:
        (cadquery.Shape): A single native solid on Z=0 with engraved mouth diameters in mm.
    """
    import cadquery as cq
    from dataclasses import replace
    from .design.mounts import Counterbore
    from .design.frames import Frame
    positive(floor, "Coupon floor")
    if entry_depth is not None:
        positive(entry_depth, "Entry depth")
    values = tuple(diameters)
    if not 2 <= len(values) <= 12 or len({round(d, 2) for d in values}) != len(values):
        raise ValueError("Supply 2–12 distinct coupon diameters")
    if pocket.entry or (entry_depth is not None and entry_depth >= pocket.depth):
        raise ValueError("Use a straight pocket and an entry shallower than the bore")
    for d in values:
        positive(d, "Coupon diameter")
        if abs(d - round(d, 2)) > _EPS:
            raise ValueError("Specify coupon diameters to 0.01 mm")
        if entry_depth is not None and d < pocket.diameter:
            raise ValueError("Use entry diameters at least as wide as the bore")
    pitch = max(14, max(values) + 6)
    height = pocket.depth + floor
    width = pitch * len(values)
    block = (cq.Workplane("XY").box(width, pitch+5, height, centered=False)
             .edges("|Z").fillet(1.5).val())
    cutters = []
    for i, diameter in enumerate(values):
        x = pitch * (i + .5)
        if entry_depth is None:
            hole = replace(pocket, diameter=diameter)
        else:
            entry = Counterbore(diameter, entry_depth) if diameter > pocket.diameter else None
            hole = replace(pocket, entry=entry)
        cutters.extend(hole._cutters(Frame((x, pitch/2+5, height)), 0, 0, -1))
        label = f"{diameter:.2f}".rstrip("0").rstrip(".")
        text = (cq.Workplane("XY", origin=(x, 3, height))
                .text(label, 3.5, -min(.6, height/2), combine=False).val())
        cutters.append(text)
    result = block.cut(*cutters).clean()
    if not result.isValid() or len(result.Solids()) != 1:
        raise ValueError("Could not build a solid insert coupon")
    return result


def export_coupon(output, bore, depth, diameters, entry_depth):
    """Export the same calibrated test strip from the desktop and CLI."""
    from pathlib import Path
    from cadquery import exporters
    from .design.mounts import InsertPocket
    output = Path(output)
    if output.suffix.lower() not in {".step", ".stl"}:
        raise ValueError("Choose a .step or .stl output file")
    strip = insert_coupon(InsertPocket(bore, depth), diameters, entry_depth=entry_depth)
    output.parent.mkdir(parents=True, exist_ok=True)
    exporters.export(strip, str(output), tolerance=.01, angularTolerance=.1)
    return {"output": str(output), "diameters": diameters,
            "bore": bore, "depth": depth, "entry_depth": entry_depth}

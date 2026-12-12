"""Project-owned design checks shared by the desktop, experiments and CI."""

import json
from math import isfinite
from pathlib import Path
from urllib.parse import quote

from OCP.Bnd import Bnd_Box
from OCP.BRepBndLib import BRepBndLib

from ._project import Assembly
from .geometry import Mesh, shape
from .inspection import probe_fit


def _number(value):
    return type(value) in (float, int) and isfinite(value)


def validate(rules):
    if not isinstance(rules, list) or len(rules) > 64:
        raise ValueError("Expected a list of up to 64 requirements")
    names = set()
    for rule in rules:
        if not isinstance(rule, dict) or set(rule) - {
            "name",
            "ids",
            "metric",
            "limit",
            "travel",
            "steps",
            "sites",
            "tolerance",
        }:
            raise ValueError("Invalid requirement fields")
        name, ids, metric = (rule.get(key) for key in ("name", "ids", "metric"))
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80 or name in names:
            raise ValueError("Choose a unique requirement name (1–80 characters)")
        names.add(name)
        if (
            not isinstance(ids, list)
            or not all(isinstance(i, str) and i.startswith("/") for i in ids)
            or (metric != "pitch" and len(ids) != len(set(ids)))
        ):
            raise ValueError(f"{name}: expected distinct installed paths")
        if not _number(rule.get("limit")) or rule["limit"] < 0:
            raise ValueError(f"{name}: expected a nonnegative limit")
        if metric == "pitch":
            sites = rule.get("sites")
            if (
                len(ids) != 2
                or not isinstance(sites, list)
                or len(sites) != 2
                or not all(
                    isinstance(s, dict)
                    and set(s) == {"name", "site"}
                    and isinstance(s["name"], str)
                    and s["name"]
                    and type(s["site"]) is int
                    and s["site"] >= 0
                    for s in sites
                )
                or (ids[0] == ids[1] and sites[0] == sites[1])
                or not _number(rule.get("tolerance"))
                or rule["tolerance"] < 0
                or "steps" in rule
                or "travel" in rule
            ):
                raise ValueError(
                    f"{name}: choose two distinct named hole sites and a nonnegative tolerance"
                )
            continue
        if "sites" in rule or "tolerance" in rule:
            raise ValueError(f"{name}: sites and tolerance require a pitch check")
        if metric == "min_gap":
            if not 2 <= len(ids) <= 17:
                raise ValueError(f"{name}: select a moving part and 1–16 obstacles")
            if "travel" in rule:
                travel, steps = rule["travel"], rule.get("steps", 8)
                if (
                    not isinstance(travel, list)
                    or len(travel) != 3
                    or not all(map(_number, travel))
                    or not any(travel)
                ):
                    raise ValueError(f"{name}: choose nonzero XYZ travel")
                if (
                    type(steps) is not int
                    or not 1 <= steps <= 20
                    or (steps + 1) * (len(ids) - 1) > 64
                ):
                    raise ValueError(f"{name}: use 1–20 steps and at most 64 pair samples")
            elif "steps" in rule:
                raise ValueError(f"{name}: steps require travel")
        elif (
            metric not in ("max_x", "max_y", "max_z", "max_volume")
            or len(ids) != 1
            or "travel" in rule
            or "steps" in rule
        ):
            raise ValueError(f"{name}: choose one component and a size or volume metric")


def _check(rule, models, metadata):
    ids, metric, limit = rule["ids"], rule["metric"], rule["limit"]
    if metric == "pitch":
        from .spatial import site_pitch

        value, targets = site_pitch(models, metadata, ids, rule["sites"])
        ok = abs(value - limit) <= rule["tolerance"] + 1e-7
        evidence = {"targets": targets}
        envelope = False
    elif metric == "min_gap":
        probe = probe_fit(models, metadata, ids, rule.get("travel"), rule.get("steps", 8))
        worst = probe["samples"][probe["worst"]]
        pair = worst["pairs"][0]
        value = pair["gap_mm"]
        evidence = dict(
            offset=worst["offset"],
            obstacle=pair["id"],
            kind=pair["kind"],
            overlap_mm3=pair["overlap_mm3"],
            scope=probe["scope"],
        )
        ok = pair["kind"] != "overlap" and value + 1e-7 >= limit
        envelope = bool(probe["envelope_ids"])
    else:
        id = ids[0]
        model = models.get(id)
        if model is None:
            raise ValueError(f"Unknown component: {id}")
        if isinstance(model, Mesh) or not model.Solids():
            raise ValueError("Requires native solids")
        if metric == "max_volume":
            value = model.Volume()
        else:
            box = Bnd_Box()
            BRepBndLib.AddOptimal_s(model.wrapped, box, False, False)
            bounds = box.Get()
            axis = "xyz".index(metric[-1])
            value = bounds[axis + 3] - bounds[axis]
        ok = value <= limit + 1e-7
        data = metadata[id]["metadata"]
        envelope = (
            data.get("representation") == "envelope"
            or data.get("spec", {}).get("representation") == "envelope"
        )
        evidence = {}
    if not isfinite(value):
        raise ValueError("Could not verify geometry")
    if envelope:
        return dict(status="unverified", value=value, reason="Envelope geometry", **evidence)
    return dict(status="pass" if ok else "fail", value=value, **evidence)


def evaluate(rules, models, metadata):
    validate(rules)
    results = []
    for rule in rules:
        try:
            result = _check(rule, models, metadata)
        except Exception as error:
            result = dict(status="unverified", reason=str(error))
        results.append({"rule": rule, **result})
    return results


def check_project(project, reference):
    module, _, attr = reference.partition(":")
    file = Path("cadkit-requirements") / f"{module}--{attr or 'PROJECT'}.json"
    doc = json.loads(file.read_text(encoding="utf8"))
    if not isinstance(doc, dict) or doc.get("version") != 1 or not doc.get("rules"):
        raise ValueError("Expected nonempty CadKit requirements version 1")
    models, metadata = {}, {}

    def visit(node, parent=""):
        path = parent + "/" + quote(node.name, safe="")
        if isinstance(node, Assembly):
            for child in node.children:
                visit(child, path)
        else:
            models[path] = shape(node.model)
            metadata[path] = {"metadata": node.metadata, "part": node.part}

    visit(project.get_assembly())
    return evaluate(doc["rules"], models, metadata)

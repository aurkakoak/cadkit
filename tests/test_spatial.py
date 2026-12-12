import json
from functools import partial
from math import pi

import cadquery as cq
import pytest
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
from OCP.Geom import Geom_CylindricalSurface, Geom_RectangularTrimmedSurface
from OCP.gp import gp_Ax3

import cadkit as ck
from cadkit.cli import main
from cadkit.desktop import Session
from cadkit.requirements import evaluate

pytest.importorskip("ocp_tessellate")


def fixture(pitch=20):
    def body():
        return cq.Workplane("XY").box(30, 20, 4).val()

    part = ck.Part(
        "plate",
        body,
        ck.FDM("PETG"),
        features={
            "mount": ck.Hole(
                4,
                4,
                ck.Frame((0, 0, -2)),
                ck.PointPattern(((-pitch / 2, 0), (pitch / 2, 0))),
                through=True,
            )
        },
    )
    assembly = ck.Assembly("holder")
    for i, x in enumerate([0, 40]):
        assembly.fix(assembly.add(f"plate{i}", part), at=ck.Frame((x, 3, 5)))
    return Session(assembly.as_project())


def test_native_selection_resolves_sites_and_distinguishes_surface_from_axis():
    session = fixture()
    id = "/holder/plate1"
    revision = session.revision
    result = session.query_geometry(revision, id=id, kind="face", geometry="CYLINDER", radius=2)
    assert result["total"] == 2
    assert result["source"]["file"] == __file__
    assert {e["feature_matches"][0]["site"] for e in result["entities"]} == {0, 1}
    pair = session.select_geometry(revision, [e["ref"] for e in result["entities"]])
    assert pair["axis_distance_mm"] == pytest.approx(20)
    assert pair["minimum_mm"] == pytest.approx(16)
    assert session.query_geometry(revision, id=id, kind="edge", radius=2, limit=1)["total"] == 4
    edge = session.select_geometry(revision, [dict(id=id, kind="edge", near=[32, 3, 7])])[
        "entities"
    ][0]
    assert edge["type"] == "CIRCLE" and edge["outline"]
    assert edge["feature_matches"][0]["origin"] == pytest.approx([30, 3, 3])
    planes = session.select_geometry(
        revision, [dict(id=id, kind="face", near=[40, 3, z]) for z in [7, 3]]
    )
    assert planes["offset_along_normal_mm"] == pytest.approx(-4)
    assert planes["entities"][0]["normal"] == pytest.approx([0, 0, 1])
    with pytest.raises(ValueError, match="older"):
        session.select_geometry("old", [edge["ref"]])
    with pytest.raises(ValueError, match="index"):
        session.select_geometry(revision, [dict(id=id, kind="edge", index=-1)])


def test_trimmed_cylinder_resolves_installed_axis_and_named_site():
    session = fixture()
    session.scene()
    id = "/holder/plate1"
    # A trimmed patch has an off-axis centre and no Axis/Radius methods of its own.
    patch = Geom_RectangularTrimmedSurface(Geom_CylindricalSurface(gp_Ax3(), 2), 0, pi, 0, 4)
    face = cq.Face(BRepBuilderAPI_MakeFace(patch, 1e-7).Face())
    session.models[id] = face.moved(cq.Location((30, 3, 3)))
    result = session.query_geometry(session.revision, id=id, kind="face", radius=2)
    [entity] = result["entities"]
    assert entity["feature_matches"][0]["site"] == 0
    assert session.query_geometry(session.revision, id=id, kind="face", radius=3)["total"] == 0
    [selected] = session.select_geometry(session.revision, [entity["ref"]])["entities"]
    assert selected["radius_mm"] == pytest.approx(2)
    assert selected["axis_point"] == pytest.approx([30, 3, 5])
    assert selected["axis"] == pytest.approx([0, 0, 1])


def test_partial_body_links_to_the_bound_builder():
    def make_plate(width):
        return cq.Workplane("XY").box(width, 20, 4).val()

    part = ck.Part("plate", partial(make_plate, width=30), ck.FDM("PETG"))
    assembly = ck.Assembly("holder")
    assembly.fix(assembly.add("plate", part))
    session = Session(assembly.as_project())
    source = session.query_geometry(session.revision, id="/holder/plate", kind="face")["source"]
    assert source["file"] == __file__
    assert source["symbol"] == make_plate.__qualname__


def test_requirements_cli_and_worker_agree_and_overlap_fails_zero(tmp_path, monkeypatch, capsys):
    monkeypatch.chdir(tmp_path)
    session = fixture()
    ids = ["/holder/plate0", "/holder/plate1"]
    rules = [
        dict(name="clearance", metric="min_gap", ids=ids, limit=10),
        dict(name="travel", metric="min_gap", ids=ids, limit=0, travel=[12, 0, 0], steps=2),
        dict(name="width", metric="max_x", ids=ids[:1], limit=30),
        dict(name="plastic", metric="max_volume", ids=ids[:1], limit=1000),
        dict(name="removed", metric="max_z", ids=["/missing"], limit=45),
    ]
    folder = tmp_path / "cadkit-requirements"
    folder.mkdir()
    (folder / "project--PROJECT.json").write_text(json.dumps(dict(version=1, rules=rules)))
    assert main(["requirements"], project=session.project) == 1
    results = json.loads(capsys.readouterr().out)
    expected = ["pass", "fail", "pass", "fail", "unverified"]
    assert [r["status"] for r in results] == expected
    assert results[1]["kind"] == "overlap" and results[1]["offset"][0] == 12
    report = session.check_requirements(session.revision, rules)
    assert [r["status"] for r in report["results"]] == expected
    session.metadata[ids[0]]["metadata"]["representation"] = "envelope"
    assert evaluate(rules, session.models, session.metadata)[0]["status"] == "unverified"
    with pytest.raises(ValueError, match="unique"):
        session.check_requirements(session.revision, rules * 2)


def test_experiment_applies_only_reviewed_literals_without_touching_disk(tmp_path, monkeypatch):
    from cadkit.experiments import Experiment, dimensions
    import hashlib
    import types

    monkeypatch.chdir(tmp_path)
    source = "LENGTH: float = -2.5  # value\r\nOTHER = 1 + 2\r\nFLAG = True\r\n".encode()
    file = tmp_path / "inputs.py"
    file.write_bytes(source)
    [param] = dimensions(source)
    sha = hashlib.sha256(source).hexdigest()
    trial = Experiment("inputs.py", sha, [[param["start"], param["end"], "4.75"]])
    mod = types.ModuleType("inputs")
    trial.exec_module(mod)
    assert mod.LENGTH == 4.75 and file.read_bytes() == source
    with pytest.raises(ValueError, match="numeric"):
        Experiment("inputs.py", sha, [[0, 3, "1"]])
    with pytest.raises(ValueError, match="changed"):
        Experiment("inputs.py", "old", [])


def test_pitch_tracks_hole_sites_across_edits_and_rejects_ambiguous_geometry():
    id = "/holder/plate1"
    rule = dict(
        name="Bracket pitch",
        ids=[id, id],
        metric="pitch",
        limit=20,
        tolerance=0.1,
        sites=[dict(name="mount", site=i) for i in [0, 1]],
    )
    for pitch, status in [(20, "pass"), (20.1, "pass"), (21, "fail")]:
        session = fixture(pitch)
        [reading] = session.check_requirements(session.revision, [rule])["results"]
        assert reading["status"] == status
        pair = session.select_geometry(session.revision, reading["targets"])
        assert pair["axis_distance_mm"] == pytest.approx(pitch)
    features = session.metadata[id]["metadata"]["design"]["features"]
    features["duplicate"] = features["mount"]
    [result] = evaluate([rule], session.models, session.metadata)
    assert result["status"] == "unverified" and "Ambiguous" in result["reason"]
    features.clear()
    assert evaluate([rule], session.models, session.metadata)[0]["status"] == "unverified"
    with pytest.raises(ValueError, match="distinct"):
        evaluate([{**rule, "sites": [rule["sites"][0]] * 2}], session.models, session.metadata)

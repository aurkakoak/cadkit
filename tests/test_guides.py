"""Guide references, sequence and rendering share the installed assembly."""
from dataclasses import replace
import json
import xml.etree.ElementTree as ET

import cadquery as cq
import pytest
import cadkit as ck
from cadkit.desktop import Session
from cadkit.guide_export import export_guide
from cadkit.mechanics import component_index
from test_design import assembly, definitions


def fixture():
    a = assembly(*definitions())
    a.guide(ck.AssemblyGuide("Fixture", (
        ck.GuideStep("base", "Base", "Place the base.", add=("base",)),
        ck.GuideStep("plate", "Plate", "Seat and fasten the plate.", add=("plate",), fasten=("mount",), checks=("Flush seating.",)),
        ck.GuideStep("check", "Check", "Inspect the top face.", focus=("plate",), view="top"),
    ), preparation=("Fit inserts before assembly.",), tools=("Driver",)))
    return a


def test_nested_occurrences_resolve_to_real_hardware_and_own_frame():
    child = fixture()
    parent = ck.Assembly("machine")
    parent.fix(parent.add("left", child))
    parent.fix(parent.add("right", child), at=ck.Frame((100, 30, 0), x=(0, 1, 0)))
    project = parent.as_project()
    guides = project.guide_descriptions()
    index = component_index(project.get_assembly())
    assert [g["id"] for g in guides] == ["/machine/left", "/machine/right"]
    assert guides[1]["frame"]["origin"] == pytest.approx((100, 30, 0))
    assert guides[1]["frame"]["x"] == pytest.approx((0, 1, 0))
    for guide in guides:
        final = guide["steps"][1]
        assert set(final["installed"]) <= index.keys()
        assert len(final["installed"]) == 6  # two parts, two bolts, two inserts
        assert sum(row["quantity"] for row in final["hardware"]) == 4
        assert guide["steps"][2]["visible"] == [guide["id"] + "/plate"]
    assert set(guides[0]["steps"][1]["installed"]).isdisjoint(guides[1]["steps"][1]["installed"])


def test_guides_are_lazy_and_snapshotted():
    calls = []
    a = ck.Assembly("fixture")
    p = ck.Part("base", lambda: calls.append(1) or cq.Solid.makeBox(1, 1, 1), ck.FDM("PLA"))
    a.fix(a.add(p))
    steps = [ck.GuideStep("base", "Base", "Place base.", add=["base"])]
    a.guide(ck.AssemblyGuide("Guide", steps))
    project = a.as_project()
    steps.clear()
    a.fix(a.add("later", p), at=ck.Frame((5, 0, 0)))
    assert len(project.describe()["guides"][0]["steps"]) == 1
    assert calls == []
    json.dumps(project.describe())


@pytest.mark.parametrize("steps,match", [
    ((ck.GuideStep("bad", "Bad", "Test", add=("missing",)),), "unknown guide component"),
    ((ck.GuideStep("base", "Base", "Test", add=("base",)),), "omits components"),
    ((ck.GuideStep("one", "One", "Test", add=("base",)), ck.GuideStep("two", "Two", "Test", add=("base", "plate"))), "more than once"),
    ((ck.GuideStep("one", "One", "Test", add=("base",), fasten=("mount",)),), "uninstalled"),
    ((ck.GuideStep("one", "One", "Test", add=("base", "plate"), fasten=("missing",)),), "unknown fastening"),
    ((ck.GuideStep("one", "One", "Test", add=("base", "plate")),), "omits fastenings"),
    ((ck.GuideStep("one", "One", "Test", add=("base",), focus=("plate",)),), "not yet installed"),
    ((ck.GuideStep("one", "One", "Test", add=("base", "plate"), fasten=("mount", "mount")),), "fastening used more than once"),
])
def test_bad_references_and_sequence_fail_before_geometry(steps, match):
    a = assembly(*definitions())
    a.guide(ck.AssemblyGuide("Invalid", steps))
    with pytest.raises(ValueError, match=match):
        a.as_project()


def test_printable_native_drawings_and_desktop_revision(tmp_path):
    a = fixture()
    a._guide = replace(a._guide, title="Fixture <script>")
    project = a.as_project()
    session = Session(project)
    scene = session.scene()
    assert scene["guides"] == project.guide_descriptions()
    with pytest.raises(ValueError, match="older build"):
        session.export_guide("stale", "/fixture", tmp_path)
    result = session.export_guide(scene["revision"], "/fixture", tmp_path)
    manifest = json.loads((tmp_path / "guide.json").read_text())
    assert manifest["revision"] == scene["revision"]
    assert len(manifest["drawings"]) == result["steps"] == 3
    html = (tmp_path / "index.html").read_text()
    assert "&lt;script&gt;" in html and "Fixture <script>" not in html
    assert "@page{size:A4" in html and "2 × M3-0.5" in html
    for row in manifest["drawings"]:
        svg = ET.parse(tmp_path / row["file"])
        assert svg.findall(".//{http://www.w3.org/2000/svg}path")
        assert len(svg.getroot().get("viewBox").split()) == 4
    with pytest.raises(ValueError, match="Unknown assembly guide"):
        export_guide(project, "/missing", tmp_path)


def test_initial_parts_and_duplicate_ids():
    a = assembly(*definitions())
    a.guide(ck.AssemblyGuide("Fixture", (
        ck.GuideStep("plate", "Plate", "Fit.", add=("plate",), fasten=("mount",)),
    ), initial=("base",)))
    assert len(a.as_project().guide_descriptions()[0]["steps"][0]["installed"]) == 6
    with pytest.raises(ValueError, match="Duplicate guide step"):
        ck.AssemblyGuide("Bad", (a._guide.steps[0], a._guide.steps[0]))


def test_mesh_drawings_fail_explicitly_before_writing(tmp_path):
    from cadkit.geometry import mesh
    a = ck.Assembly("mesh-fixture")
    a.fix(a.add(ck.Part("part", lambda: mesh(cq.Solid.makeBox(3, 4, 5)), ck.FDM("PLA"))))
    a.guide(ck.AssemblyGuide("Mesh", (ck.GuideStep("part", "Part", "Fit part.", add=("part",)),)))
    with pytest.raises(ValueError, match="require native geometry"):
        export_guide(a.as_project(), "/mesh-fixture", tmp_path / "out")
    assert not (tmp_path / "out").exists()

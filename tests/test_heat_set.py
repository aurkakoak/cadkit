"""Cold pilot entry is independent of installed interference and screw grip."""
from dataclasses import replace
import json
from math import pi

import cadquery as cq
import pytest

import cadkit as ck


def insert(**changes):
    return ck.FastenerSpec.heat_set("M3-0.5", **{
        "length_mm": 5.7, "outer_diameter_mm": 4.6,
        "pilot_diameter_mm": 4.05, "pilot_length_mm": .6,
        "manufacturer": "Example", **changes,
    })


def mount(pocket):
    return ck.InsertMount(ck.PointPattern(((0, 0), (10, 0))),
                          ck.FastenerSpec("socket_head_cap_screw", "M3-0.5", length_mm=6),
                          insert(), 3.4, pocket, 3)


def test_insert_pilot_is_at_the_leading_end_and_part_of_identity():
    spec = insert()
    shape = spec.build()
    assert shape.isValid() and len(shape.Solids()) == 1
    assert shape.Volume() == pytest.approx(pi/4*((4.6**2-3**2)*5.1 + (4.05**2-3**2)*.6))
    assert shape.isInside((2.25, 0, 5.0))
    assert not shape.isInside((2.25, 0, 5.2))
    assert shape.isInside((2, 0, 5.6))
    assert not shape.isInside((1.4, 0, 5.6))
    assert spec.dimensions()["thread_pitch_mm"] == .5
    assert spec.id != insert(pilot_diameter_mm=4).id
    assert spec.representation == "envelope"
    assert spec.describe()["insert_profile"]["pilot_length_mm"] == .6


@pytest.mark.parametrize("bad", [dict(pilot_diameter_mm=3), dict(pilot_diameter_mm=4.6),
                                 dict(pilot_length_mm=5.7), dict(pilot_length_mm=0),
                                 dict(outer_diameter_mm=float("inf"))])
def test_bad_profile_rejected(bad):
    with pytest.raises(ValueError):
        insert(**bad)


def test_entry_sizing_checks_full_ring_and_estimated_printed_diameter():
    straight = ck.InsertPocket(4, 6.7)
    assert straight.fit(insert())["start_clearance_mm"] == pytest.approx(-.05)
    assert straight.fit(insert())["status"] == "fail"
    assert straight.fit(insert(pilot_diameter_mm=4))["status"] == "fail"
    short = replace(straight, entry=ck.Counterbore(4.25, .5))
    assert short.fit(insert())["status"] == "fail"
    assert short.fit(insert())["free_start_mm"] == .5
    sized = straight.with_lead_in(insert(), clearance=.1, undersize=.1)
    assert sized.entry.diameter == pytest.approx(4.25)
    assert sized.entry.depth == .6
    fit = sized.fit(insert(), undersize=.1)
    assert fit["start_clearance_mm"] == pytest.approx(.1)
    assert fit["body_interference_mm"] == pytest.approx(.7)
    assert fit["bottom_clearance_mm"] == pytest.approx(1)
    assert fit["status"] == "pass"
    assert sized.fit(insert(), undersize=.25)["status"] == "fail"
    assert straight.with_lead_in(insert(pilot_diameter_mm=3.8), clearance=.1) == straight
    assert ck.InsertPocket(4.7, 6.7).fit(insert())["status"] == "fail"
    with pytest.raises(ValueError):
        straight.with_lead_in(insert(), clearance=.6)
    with pytest.raises(ValueError):
        replace(straight, entry=ck.Counterbore(4.2, 6.7))
    with pytest.raises(ValueError):
        replace(straight, insert_outer_diameter=4.8).feature(insert=insert())


def test_pocket_entry_only_cuts_mouth_on_both_frame_conventions():
    p = ck.InsertPocket(4, 6.7, entry=ck.Counterbore(4.25, .6))
    plate = cq.Solid.makeBox(21, 10, 8, (-5, -5, 0))
    standalone = p.feature(insert=insert(), pattern=mount(p).pattern)
    m = mount(p)
    receiver = m.insert_side(at=ck.Frame((0, 0, 8)))
    expected = 2*pi/4*(4**2*6.1 + 4.25**2*.6)
    for feature, z, sign in [(standalone, 0, 1), (receiver, 8, -1)]:
        part = feature.apply(plate)
        assert part.isValid() and plate.Volume()-part.Volume() == pytest.approx(expected)
        for x in [0, 10]:
            assert not part.isInside((x+2.05, 0, z+sign*.5))
            assert part.isInside((x+2.05, 0, z+sign*.7))
            assert part.isInside((x, 0, z+sign*6.71))
        assert feature.describe()["operations"][0]["quantity"] == 2
    assert m.insert_side(supplied=True).apply(plate) is plate
    with pytest.raises(ValueError, match="wall"):
        ck.InsertBoss(p, outer_diameter=4.2, depth=7)


def receiver_project(pocket, spec=None):
    feature = pocket.feature(insert=spec, pattern=ck.PointPattern(((-5, 0), (5, 0))))
    block = ck.Part("base", lambda: cq.Workplane("XY").rect(24, 12).extrude(8),
                    ck.FDM("PETG"), features={"cover": feature})
    design = ck.Assembly("fixture")
    design.fix(design.add("base", block), at=ck.Frame((20, 30, 40), z=(0, 1, 0)))
    return design.as_project()


def test_cli_compares_one_trial_without_modifying_installed_geometry(capsys):
    from cadkit.cli import main
    spec = ck.FastenerSpec("heat_set_insert", "M3-0.5", length_mm=5.7)
    project = receiver_project(ck.InsertPocket(4, 6.7, 4.6), spec)
    assert main(["inserts"], project=project) == 0
    assert json.loads(capsys.readouterr().out)["counts"]["unverified"] == 2
    args = ["inserts", "--native", "--id", "/fixture/base", "--feature", "cover",
            "--pilot-diameter", "4.01", "--pilot-length", ".6", "--clearance", ".05",
            "--entry-diameter", "4.1", "--entry-depth", ".8"]
    assert main(args, project=project) == 1
    report = json.loads(capsys.readouterr().out)
    assert report["counts"]["fail"] == 2
    row, = report["receivers"]
    assert row["sites"][0]["origin"] == pytest.approx([15, 30, 40])
    assert row["sites"][1]["axis"] == pytest.approx([0, 1, 0])
    assert all(site["pilot_overlap_mm3"] > .01 for site in row["sites"])
    assert row["fit"]["problems"] == ["pilot_blocked", "native_obstruction"]
    assert row["trial"]["fit"]["status"] == "pass"
    assert "native_status" not in row["trial"]["fit"]
    assert "entry" not in row["pocket"]


def test_native_start_catches_a_local_obstruction_and_rejects_stale_builds():
    pytest.importorskip("ocp_tessellate")
    from cadkit.desktop import Session
    p = ck.InsertPocket(4, 6.7, entry=ck.Counterbore(4.1, .6))
    session = Session(receiver_project(p, insert()))
    row, = session.scene()["inserts"]
    assert row["fit"]["status"] == "pass"
    with pytest.raises(ValueError, match="older build"):
        session.inspect_inserts("old")
    geometry = session.query_geometry(session.revision, id=row["id"], kind="face",
                                      geometry="CYLINDER", radius=2.05)
    assert {e["feature_matches"][0]["site"] for e in geometry["entities"]} == {0, 1}
    # A cap added after the pocket cut is invisible to dimensional checks.
    path = row["id"]
    cap = cq.Solid.makeBox(5, .2, 5, (12.5, 30, 37.5))
    session.models[path] = session.models[path].fuse(cap)
    report = session.inspect_inserts(session.revision, native=True)
    assert report["counts"] == {"pass": 1, "fail": 1, "unverified": 0}
    checked, = report["receivers"]
    assert checked["fit"]["problems"] == ["native_obstruction"]
    assert checked["sites"][0]["pilot_overlap_mm3"] > 2
    assert checked["sites"][1]["pilot_overlap_mm3"] == pytest.approx(0)
    assert row["fit"]["status"] == "pass"


def test_bounded_installation_overlap_and_assembly_start_are_independent():
    spec = insert()
    pocket = ck.InsertPocket(4, 6.7, entry=ck.Counterbore(4.1, .8))
    installed = pocket.feature(insert=spec).apply(cq.Solid.makeBox(12, 12, 8, (-6, -6, 0)))
    assert pocket.overlap_bound(spec) == pytest.approx(installed.intersect(spec.build()).Volume())
    for p, expected in ((pocket, "pass"), (ck.InsertPocket(4, 6.7), "fail")):
        report = receiver_project(p, spec).validate_mechanics(scan_collisions=False)
        finding, = [f for f in report["findings"] if f["code"] == "insert-start-cover"]
        assert finding["status"] == expected
        assert finding["component_ids"] == ["/fixture/base"]


def test_entry_sizing_rejects_invalid_overrides():
    from cadkit.inserts import assess
    p = ck.InsertPocket(4, 6.7).describe()
    for options in (dict(pilot_diameter=4.05), dict(pilot_length=.6), dict(undersize=4.0),
                    dict(pilot_diameter=4.6, pilot_length=.6), dict(clearance=-1)):
        with pytest.raises(ValueError):
            assess(p, insert().describe(), **options)
    assert assess(p, None)["status"] == "unverified"


def test_coupon_preserves_bore_control_steps_and_floor(tmp_path):
    import trimesh
    from cadkit.cli import main
    pocket = ck.InsertPocket(4, 6.7)
    coupon = ck.insert_coupon(pocket, [4, 4.1, 4.2], entry_depth=.8)
    assert coupon.isValid() and len(coupon.Solids()) == 1
    assert coupon.BoundingBox().zmin == pytest.approx(0, abs=1e-6)
    for i in range(3):
        x = (i+.5)*14
        assert coupon.isInside((x, 12, 1.59))
        assert not coupon.isInside((x, 12, 1.61))
        assert coupon.isInside((x+2.02, 12, 7.49))
        assert coupon.isInside((x+2.02, 12, 7.51)) == (i == 0)
    for values in [[4], [4, 4], [3.9, 4], [4, 4.001]]:
        with pytest.raises(ValueError):
            ck.insert_coupon(pocket, values, entry_depth=.8)
    path = tmp_path/"strip.stl"
    assert main(["insert-coupon", "--bore", "4", "--depth", "6.7", "--entry-depth", ".8",
                 "--diameters", "4", "4.1", "4.2", "--output", str(path)]) == 0
    mesh = trimesh.load_mesh(path)
    assert mesh.is_volume and mesh.body_count == 1


def test_straight_trial_and_coupon_change_interference_along_the_full_bore(capsys):
    from cadkit.cli import main
    p = ck.InsertPocket(4, 6.7)
    args = ["inserts", "--id", "/fixture/base", "--feature", "cover", "--trial-bore", "4.1"]
    assert main(args, project=receiver_project(p, insert())) == 1
    row, = json.loads(capsys.readouterr().out)["receivers"]
    assert row["trial"]["fit"]["status"] == "pass"
    assert row["trial"]["fit"]["body_interference_mm"] == pytest.approx(.5)
    assert row["fit"]["body_interference_mm"] == pytest.approx(.6)
    assert row["pocket"]["diameter"] == 4
    strip = ck.insert_coupon(p, [4, 4.1])
    assert strip.isInside((7+2.03, 12, 2))
    assert not strip.isInside((21+2.03, 12, 2))
    with pytest.raises(ValueError, match="wall"):
        ck.InsertBoss(p, insert=insert(), outer_diameter=4.5, depth=7)

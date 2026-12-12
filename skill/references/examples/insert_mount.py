"""Runnable declarative example, using CadQuery bodies and qualified insert envelopes.

PYTHONPATH=src:examples python -m cadkit.cli --project insert_mount:PROJECT describe
"""
import cadquery as cq
from cadkit import FastenerSpec
import cadkit as ck


# Illustrative measurements only. Use your insert and a coupon from your printer.
PILOT_DIAMETER = 4.01
PILOT_LENGTH = .6
BORE_DIAMETER = 4.0
ENTRY_DIAMETER = 4.1
ENTRY_DEPTH = .8
INSERT = FastenerSpec.heat_set(
    "M3-0.5", length_mm=5.7, outer_diameter_mm=4.6,
    pilot_diameter_mm=PILOT_DIAMETER, pilot_length_mm=PILOT_LENGTH, manufacturer="Example",
)
POCKET = ck.InsertPocket(BORE_DIAMETER, 6.7, entry=ck.Counterbore(ENTRY_DIAMETER, ENTRY_DEPTH))


MOUNT = ck.InsertMount(
    pattern=ck.PolarPattern(8, (0, 180)),
    screw=FastenerSpec("socket_head_cap_screw", "M3-0.5", length_mm=6),
    insert=INSERT,
    clearance_diameter=3.4,
    pocket=POCKET,
    minimum_engagement=3,
)

COVER = ck.Part(
    name="cover", body=lambda: cq.Workplane("XY").rect(30, 20).extrude(2.4),
    manufacture=ck.FDM("unspecified"),
    features={"mount": MOUNT.clearance_side(thickness=2.4, head_recess=ck.Counterbore(6.2, 1.2))},
)
BASE = ck.Part(
    name="base", body=lambda: cq.Workplane("XY").rect(30, 20).extrude(-8),
    manufacture=ck.FDM("unspecified"), features={"mount": MOUNT.insert_side()},
)

DESIGN = ck.Assembly("insert-mount")
base = DESIGN.add("base", BASE)
cover = DESIGN.add("cover", COVER)
DESIGN.fix(base)
DESIGN.connect("cover-mount", MOUNT, through=cover.feature("mount"), into=base.feature("mount"))
PROJECT = DESIGN.as_project()

# Mounts and attachments

```python
import cadkit as ck
from cadkit import FastenerSpec
```

These recipes share hardware dimensions between explicitly
owned part features. Use the same mount object to create every matching role,
then bind those roles with an [assembly connection](design-assemblies.md).
Matching values on two separate mount objects are not enough.

## Mating-datum convention

Mount role frames coincide at the receiver/clamped-part interface. **+Z points
out of the receiver toward the clamped parts.** Receiver pockets extend into
negative Z; clamped layers occupy positive Z. This convention is different
from standalone Hole and InsertPocket features, whose +Z points into material.

The outermost clearance role defines the screw reference plane. Its Z position is
`offset + thickness - counterbore.depth` for a cylindrical recess, or
`offset + thickness` without a recess. A countersunk screw also references the
outer face: its nominal length includes the head. Use
`head_recess=ck.Countersink(through_diameter, head_diameter)` for its 90° conical
seat. The cone must leave positive sheet thickness below the recess; the feature
records countersinking as a secondary manufacturing operation. Layers
passed through `via=` must continuously cover the grip without gaps or overlaps.
Each intermediate instance needs its own placement.

## Heat-set inserts

Measure the smooth leading ring separately from the knurled body. Start with
the supplier's receiving bore and depth. If the ring perches on the opening,
try a short wider entry before changing the grip along the entire bore. A
thread designation alone does not specify the pilot or the printed fit.

The dimensions below illustrate one measured part and printer. Replace them
with your measurements. All dimensions and clearances are diametral in mm
except lengths and depths.

```python
import cadkit as ck

insert = ck.FastenerSpec.heat_set(
    "M3-0.5", length_mm=5.7, outer_diameter_mm=4.6,
    pilot_diameter_mm=4.01, pilot_length_mm=0.6,
)
straight = ck.InsertPocket(4.0, 6.7)
stepped = ck.InsertPocket(4.0, 6.7, entry=ck.Counterbore(4.1, 0.8))
fit = stepped.fit(insert, undersize=0.03, clearance=0.05)
assert fit["status"] == "pass"  # 4.10 − 0.03 − 4.01 = 0.06 mm
sized = straight.with_lead_in(insert, undersize=0.03, clearance=0.05)
```

Use the same insert and pocket in an `InsertMount`, a standalone
`pocket.feature(insert=insert)` or an `InsertBoss`. The entry and the blind
floor share the same datum. A 0.8 mm step leaves the floor at 6.7 mm.
`with_lead_in` returns a pocket sized for the full pilot length and a positive
diametral gap. It leaves a fitting pocket alone and refuses automatic relief
that removes the remaining grip. Check the surrounding wall before machining.

`undersize` is CAD bore diameter minus measured printed bore diameter. It
applies to the entry and bore once each. A negative value predicts oversize.
`free_start_mm` reports how far the pilot enters before heating, up to its full
length. Zero clearance fails. A shallow step may pass the tip but stop the
shoulder. Body interference and floor clearance are separate measurements.
Neither a cold start nor a bounded installed overlap verifies melt flow, pullout
strength or retention.

### Calibration and inspection

Use **Heat-set inserts** in the assembly or part inspector. Choose a receiver
and compare **Stepped** and **Straight** trials. For a 4.0 mm M3 pocket the
initial trial is 4.1 mm. This is an editable experiment. Leave both pilot
fields blank when measurements are missing. Use **Calibration strip** to export
an engraved STL even before measuring the ring.

```sh
cadkit insert-coupon --bore 4 --depth 6.7 --entry-depth 0.8 \
  --diameters 4 4.05 4.1 4.15 4.2 --output build/entries.stl
cadkit --project project:PROJECT inserts --native
```

The first command creates one straight control and four stepped entries with a
common 4 mm bore. Omit `--entry-depth` to vary the full bore. Use `.step` for
editable solids. Print with the intended material, orientation and settings.
Try the unheated pilot first, then install samples and check retention.

The second command lists declared receivers in installed coordinates. A
missing pilot stays `unverified`. Supply `--id` and `--feature` to check one
receiver. Add `--pilot-diameter` and `--pilot-length` together to test a measured
ring, plus `--undersize` and `--clearance` as needed. Compare a `--trial-bore`
or a pair of `--entry-diameter` and `--entry-depth` values. These trials do
not modify CAD. Native intersections use the current receiver solid only.
The exit code is 1 for a failed current site. Check the unverified count
before declaring success.

::: cadkit.insert_coupon
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 3

## Insert mount

::: cadkit.InsertMount
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 3
      inherited_members:
        - clearance_side
        - middle_side
      members:
        - clearance_side
        - middle_side
        - insert_side
        - describe

## Threaded mount

::: cadkit.ThreadedMount
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 3
      inherited_members:
        - clearance_side
        - middle_side
      members:
        - clearance_side
        - middle_side
        - threaded_side
        - describe

## Pocket and recess dimensions

::: cadkit.Counterbore
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 3
      members: false

::: cadkit.InsertPocket
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 3
      members:
        - feature
        - fit
        - with_lead_in

::: cadkit.InsertBoss
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 3
      members: false

## Resulting role

::: cadkit.MountFeature
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 3
      show_signature: false
      members:
        - seat
        - apply
        - describe

## Hardware attachments without placement

Use `assembly.attach()` for individually named features within an already
placed part or set of parts. These recipes derive hardware positions from
the features. They do not invent receiving geometry or a placement relationship.

::: cadkit.CaptiveNutFastening
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 3
      members:
        - describe

::: cadkit.SetScrew
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 3
      members:
        - describe

# Parts and frames

```python
import cadkit as ck
```

Definitions own local geometry and manufacturing intent; an
[assembly](design-assemblies.md) supplies installed placement. `Part.build()`
returns local geometry. `Part.build_for_print()` applies the declared fabrication
orientation and moves the result onto the bed.

Bodies can be native CadQuery shapes or explicit `cadkit.geometry.Mesh` values.
Native-only manufacturing features, finishing callbacks and sheet validation
require native bodies. Mesh parts retain their provenance and export STL, with
explicit omission reporting for STEP.

Manufacturing groups, notes, production inclusion and expected solid counts belong
to the Part. See [Project inventory](project.md#manufacturing-inventory) for
uninstalled coupons, variants and quantity overrides.

::: cadkit.Part
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 2
      members:
        - build
        - build_for_print
        - describe

## Feature protocol

Built-in [manufacturing features](design-features.md) and
[mount roles](design-mounts.md) satisfy this protocol. A custom feature must
return valid native geometry and describe its own manufacturing intent.

::: cadkit.Feature
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 3
      members: false

## Manufacturing processes

`FDM("PETG", print_rotation=(90, 0, 0))` applies explicit X/Y/Z angles for
fabrication. When the design-to-fabrication transform is already known, use
`FDM("PETG", print_frame=ck.Frame(...))` instead. A `print_frame` cannot be
combined with nonzero `print_rotation`. Both paths move the final lowest Z
point onto the bed without changing installed assembly geometry.

::: cadkit.FDM
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 3
      members: false

::: cadkit.LaserCut
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 3
      members:
        - validate

## Purchased components

::: cadkit.Purchased
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 3
      members:
        - build
        - describe

## Frame

A Frame specifies orientation with two perpendicular axes, rather than Euler
angles. Use `Frame(origin=(0, 0, 10), z=(0, 0, -1))` for a downward-facing entry
at Z=10. A frame is a datum; it does not itself move or cut the body.

::: cadkit.Frame
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 3
      members:
        - location
        - from_location
        - describe

## Patterns

Patterns live in a feature's local XY plane. For a rectangular four-hole
pattern, for example:

```python
corners = ck.PointPattern(((-20, -12), (20, -12), (20, 12), (-20, 12)))
```

::: cadkit.PointPattern
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 3
      members: false

::: cadkit.PolarPattern
    options:
      show_root_heading: true
      show_root_full_path: false
      heading_level: 3
      members:
        - points

## Incremental design inputs

Use `ck.design_project(factory, file, **scopes)` to make typed dimensions
editable from [Design review](desktop.md#design-review) and MCP. Start with a
UTF-8 file named `sizes.cadkit.json` containing `{}` next to this module.
Commit the file with the project. Each key overrides one field on one named
instance. A change to `left.bore` leaves `right.bore` at its own value.

```python
from dataclasses import dataclass
from pathlib import Path
import cadquery as cq
import cadkit as ck


@dataclass(frozen=True, kw_only=True)
class Block(ck.Dimensions):
    width: float = ck.input(24.0, unit="mm", gt=12)
    bore: float = ck.input(4.0, unit="mm", gt=0, lt=10)


def blank(width):
    return cq.Solid.makeBox(width, 12, 5)


def model(*, left, right):
    assembly = ck.Assembly("pair")
    for label, size, x in (("left", left, 0), ("right", right, left.width + 8)):
        part = ck.Part(
            label,
            body=ck.recipe(blank, size.width),
            manufacture=ck.FDM("PLA"),
            features={"bore": ck.Hole(size.bore, 5, ck.Frame((6, 6, 0)), through=True)},
        )
        assembly.fix(assembly.add(label, part), at=ck.Frame((x, 0, 0)))
    return assembly.as_project(parameters=(
        *left.parameters(scope="left"), *right.parameters(scope="right"),
    ))


PROJECT = ck.design_project(
    model, Path(__file__).with_name("sizes.cadkit.json"), left=Block(), right=Block()
)
```

The factory must return a fresh `Assembly.as_project()`. Scopes are Python
keyword names. For a variant project, call `design_project` **inside** its
variant builder so the selected variant and declared dependency files follow
the trial. Each override must pass the field's type, bounds and the enclosing
`Dimensions.validate()`. Floats accept integers. Use finite numbers, booleans
and strings. Inputs use their declared units. `parameters()` remains optional
metadata. Binding is explicit even when parameter labels differ from scope names.

A **recipe** is a promise of determinism. Pass a named module-level function
and all geometry arguments directly. Scalars, tuples and frozen dataclasses
are supported, including nested immutable fields. Functions memoized with
`functools.lru_cache` work. Prefer the few scalar inputs the body uses.
Passing the whole `Block` would invalidate the blank when only the bore changed.
Never read editable values from globals, closures or the JSON file inside a
recipe. Keep project code free of side effects. Declare any other files through
`Variants(dependencies=...)`. Use a regular body callable when those conditions
cannot be met. It will rebuild for typed edits.

The worker compares local recipes independently of occurrence locations.
Changing the left width rebuilds its blank and moves the right block. Changing
only the bore can restart from the saved blank. Built-in features are compared
in order, including names and datums. Later operations run again. Custom
features and finalizers use the ordinary build path. CLI and fabrication
exports always evaluate the edited model using the saved values. See
[cache behavior](../contributing/performance.md#persistent-native-geometry).

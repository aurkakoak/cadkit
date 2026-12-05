# Assembly guides

Attach instructions to the assembly that owns them. CadKit discovers guides in
the main assembly and every nested occurrence. The same code drives desktop
steps, native line drawings and a printable document.

```python
assembly.guide(ck.AssemblyGuide(
    "Enclosure",
    preparation=("Fit the base inserts before closing the enclosure.",),
    tools=("Hex driver",),
    steps=(
        ck.GuideStep("base", "Place base", "Place the base on the bench.",
                     add=("base",)),
        ck.GuideStep("lid", "Fit lid", "Seat the lid and tighten evenly.",
                     add=("lid",), fasten=("lid-screws",),
                     checks=("Lid seated without a gap.",), view="top"),
    ),
))
PROJECT = assembly.as_project()
```

The example assumes existing leaf instances `base` and `lid`, and a fastening
named `lid-screws` (the `fastening_name` on a mount connection, or an attachment
name). Paths are relative to the owning assembly, for example
`rotating-head/nozzle-stage/carriage`. Use exact leaf paths; a whole subassembly
does not implicitly add all its parts.

Every leaf must occur once, either in `AssemblyGuide.initial` for supplied
preassembled components or in a step's `add`. Every owned fastening must be
assigned once. CadKit rejects missing or unknown references, duplicate steps,
repeated additions, and fastening operations whose participants have not been
added yet. Validation runs when compiling the project, without building shapes.
It checks the declared sequence, not physical insertion or tool access.

`focus` can list installed leaves for a detail or bench operation. The step then
shows those leaves and completed fastenings entirely within that selection;
otherwise it shows the cumulative assembly. `view` accepts `iso`, `front`,
`rear`, `left`, `right`, `top` or `bottom` in the owning assembly's frame.
Check-only steps need no new parts or fasteners. Tools, prerequisites and
unmodeled consumables belong in the instructions.

In the desktop, open **Guides**, choose a step, and use Previous, Next, Play or
Replay. CadKit frames the step and fades in its new components. Playback does
not invent insertion paths or change geometry. Reduced-motion preferences skip
the fade. Leaving Guides restores the normal component visibility. Rebuilding
returns the guide to preparation so an old step cannot refer to a changed model.

**Print** exports an A4 PDF, self-contained `index.html`, `guide.json` and one
SVG per step into a selected folder. The drawings use native hidden-line
projection, show installed positions and include incoming-part thumbnails.
Hardware quantities and specifications come from the actual fastenings;
they include inserts that may already have been fitted during preparation.
Mesh components are explicitly rejected by the line-drawing exporter.

List guides without building geometry, then export by the returned ID:

```sh
cadkit --project project:PROJECT guide
cadkit --project project:PROJECT guide /enclosure --output-dir build/enclosure-guide
```

The CLI produces HTML, JSON and SVG. Print the HTML in a browser to create a
PDF without the desktop. All document text and drawings are local and require
no network access. Drawings are illustrations, not dimensioned manufacturing
prints. Check fits and assembly access through the mechanical contracts and
physical trials.

Agents can read `get_state.guides`, select a step with
`show_guide({revision, guide, step})`, or restore the model with `close_guide({})`.
`guide.json` retains the resolved IDs, sequence, hardware and SVG filenames for
offline review of the same instructions.

::: cadkit.AssemblyGuide
    options:
      show_root_heading: true
      show_root_full_path: false
      members: false

::: cadkit.GuideStep
    options:
      show_root_heading: true
      show_root_full_path: false
      members: false

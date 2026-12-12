# Review geometry and note placement

Use the live tool schemas for complete arguments. Read this module when a review
needs section conventions, coordinate annotations or lifecycle details.

## Faces, edges and spatial instructions

Read `get_state.geometrySelection` and `user.recentActions` before interpreting
“this face” or “these holes”. The `geometry_instruction` action carries the
user's text and the selection as it was when they sent it. Compare its revision
to the live revision. Re-query the geometry after any rebuild or variant switch.

Use `query_geometry` to find faces or edges on one native component. For example,
on the bracket example, supply the current revision and the plate's installed ID.

```json
{"revision":"…","id":"/bracket/plate","kind":"face","geometry":"CYLINDER","radius":2.15}
```

The returned `entities` carry `ref` objects. Pass one or two refs as
`select_geometry.targets` or use a known world point in mm.

```json
{"revision":"…","targets":[{"id":"/bracket/plate","kind":"face","near":[-17.85,0,2]},{"id":"/bracket/plate","kind":"face","near":[17.85,0,2]}],"show":true}
```

Read `axis_distance_mm` for pitch between parallel hole axes and
`minimum_mm` for the nearest surfaces. On this example they are 40 and
35.7 mm respectively. For parallel planes, `offset_along_normal_mm` is
signed along the first face's normal. A point on a boundary can match several
faces. Verify the returned entity type and coordinates before editing.
`source` locates the part builder when available. `feature_matches` reports
geometric matches to declared hole sites. Check the Python definition before
attributing a face to a modelling operation.

## Requirements and proposals

Read `get_state.review` for saved readings, errors and proposal summaries.
When asked to keep a fit, save a named component check with `save_requirement`.
An installed example follows.

```json
{"revision":"…","rule":{"name":"Carriage gap","metric":"min_gap","ids":["/machine/carriage","/machine/rail"],"limit":0.25}}
```

For a mounting pattern, use `metric:"pitch"` with two component IDs, a nominal
`limit` and a `tolerance` in mm. Pass two `sites` such as
`[{"name":"mount","site":0},{"name":"mount","site":1}]` from the selected
entities' `feature_matches`. Repeat the ID when both holes belong to the same
occurrence. The check resolves named sites to fresh cylindrical faces on each
build. Treat ambiguous matches and nonparallel axes as unverified.

For motion include the original probe's `travel` and `steps` inside the rule.
Use `max_x`, `max_y`, `max_z` or `max_volume` for a limit on a single installed
component. Units are mm and mm³. An overlap fails even a zero gap rule.
Missing or unsupported geometry and nominal envelopes are unverified.
Check `review.error` before relying on results. `check_requirements` reloads
the file and repeats the checks. `cadkit --project project:PROJECT requirements`
runs them without the desktop. Keep the JSON file under `cadkit-requirements/`
with the model. Editing the rules expires open proposals.

For an alternative, call `design_inputs` first. Prefer a file marked `typed`.
Use exact scoped names, units, types and limits. Call `plan_design` with
`revision`, `file` and changed `values` to predict local builds, feature restarts,
reuse and moved occurrences. A plan does not prove fit. Add `name` and call
`propose_design` to build. Check `rebuild.definitions` for actual decisions
and reasons. An unchanged body can move. Trials read the live cache without
writing to it. Only desktop confirmation saves the JSON overrides.
For Python files pass the returned uppercase numeric names directly to
`propose_design`. For a variant experiment, pass
`selection` instead. Use a stable agent identity and the same live revision.

```json
{"revision":"…","agent":"Weight","name":"Thinner plate","file":"bracket.py","values":{"THICKNESS":5}}
```

Compare the returned requirements, changed IDs and installed manufactured
volume by material. This volume excludes purchased components and does not
estimate sliced filament. Use `compare_proposals` with `id` and optional
`against` to present two designs. To build a third alternative, pass
`combine` with compatible proposal IDs from the same module to `propose_design`.
Only the user applies proposals in the desktop. Use `discard_proposal` for
your own abandoned proposals. A live rebuild clears all proposals. For edits
outside the available inputs use ordinary source tools and verify the rebuild.

## Fit probes

Call `probe_fit` with native component IDs, the installed pose and a current revision.
For an installed check omit `travel`. To explore a proposed 12 mm insertion,
keep the mount and rail fixed and translate the carriage along world Z.

```json
{"agent":"Travel","track":"rail","revision":"…","ids":["/machine/carriage","/machine/mount","/machine/rail"],"travel":[0,0,12],"steps":6,"show":true}
```

The seven positions include both endpoints. Each sample reports every
obstacle, ordered by largest overlap then smallest gap. `worst` is a zero-based
sample index. Use the returned overlap bounds to locate a section, or the
nearest points to place a dimension. The preview shows a ghost of the moved
component and the limiting pair. Read the user's choice in `get_state.fitProbe`
or `feedback().recentActions` (type `fit_sample`). Use `clear_fit_probe` when
the shared preview is no longer needed.

For a before/after comparison, set `track` on the first call. After
`wait_for_build`, repeat the same name, agent, IDs and travel samples with
the new revision. Check `baselineRevision` against the recorded revision.
Each pair's `before` reading belongs to that same obstacle at that offset,
even when the closest obstacle changed. A missing baseline starts a new
study. Keep the first reading for any comparison that must survive closing
the project or cycling through more than eight studies.

Probe only the explicit participants. The limit is 16 obstacles, 20 steps
and 64 pair samples in total. This is discrete sampling. A thin obstacle may
lie entirely between positions. A nominal envelope cannot establish physical
fit. Check `mechanical_report` for allowed overlaps and save a requirement for
clearances that must survive a rebuild.

## 2D geometry

Example `section_view` arguments, substituting live IDs and revision:

```json
{"revision":"…","ids":["/machine/clamp","/machine/shaft"],"mode":"section","plane":"XZ","offset":0,"tolerance":0.05,"show":true}
```

Planes use installed world coordinates in millimetres:

| Plane | Display axes | Section position |
| --- | --- | --- |
| XY | X/Y | Z = offset |
| XZ | X/Z | Y = offset |
| YZ | Y/Z | X = offset |

`section` intersects native shapes with the plane. `projection` projects all
native edges, including hidden ones; offset has no geometric effect. Restore
the installed pose first. Assembly IDs expand to components (maximum 100);
mesh-backed components are rejected. Curves are sampled at the requested
deflection (default 0.05 mm, range 0.001–1 mm), capped at 100,000 points.
These polylines are review geometry, not exact drawing exports or proof of fit.
Use native measurements and mechanical checks for engineering conclusions.

`show:true` opens the drawing with pan, zoom, participant highlighting and shared
notes. A missed cut reports **No intersection**. `show:false` returns labelled
polylines and bounds without changing the view. `get_state` returns a drawing
summary; screenshots include the visible drawing. `clear_section_view` preserves
notes and the 3D view. Successful rebuilds clear the drawing.

## Note placement

Prefer `target` for a note attached to a component or assembly's bounds. `offset`
is a pixel displacement from that anchor and overrides `from`; omitting both
lets the app place the card. For an arrow toward a known world location:

```json
{"revision":"…","id":"fit-arrow","text":"Check this interface","space":"world","from":[40,0,80],"point":[20,0,50]}
```

World coordinates track camera motion. Screen coordinates use `[x,y,0]`, with
x/y in 0–1 and origin at the viewport's top left. Target-only notes follow stable
IDs across rebuilds and disappear if the target is removed. Explicit `point`
or `from` coordinates and extra highlights clear on successful rebuild.

Notes support Markdown, up to 8,000 characters. Raw HTML is omitted and images
become alt text. Keep the finding in the first few lines: cards initially show
a four-line preview. An ID replaces the existing note with that ID; remove only
your own notes unless asked to clear others.

## 3D cutaway, compare, and live collaboration

- `clip`: live stencil-capped 3D clipping in world millimetres without changing
  model geometry (`mode: "cutaway"` removes one 90-degree corner quadrant;
  `mode: "slice"` cuts half-spaces; `caps: true` renders solid cut faces).
- `compare`: switches instant zero-rebuild `before`, `ghost` (translucent
  previous geometry and CAD edges for modified/removed parts), or `off`, pins
  the current baseline (`pin: true`), or filters the navigator (`changedOnly`).
  Every rebuild populates `get_state.diff` automatically.
- `set_focus`: pins the live status strip and 3D cursor on target `ids` with
  optional `step`/`total` progress while editing Python source. Clear with
  `{"active": false}` when finished.
- `feedback`: reads `unread` user thumbs-up/down votes and `recentActions`,
  acknowledges handled votes (`ack`), or shows a quick thumbs-up/down check-in
  `prompt` (optionally waiting up to `waitSeconds` seconds). User-authored 3D
  notes also appear in `get_state.user.userAnnotations`.
- Check `get_state.agent.follow` before moving the camera. The user may turn
  **Follow** off or choose another presenter in **Activity**. In either case,
  camera moves return `cameraApplied: false`. `agent.followAuthor` names the
  chosen presenter when there is one. **Take over** (`Esc`) blocks view changes
  for 10 seconds. Read-only tools (`get_state`, `inspect`, `feedback` reads)
  stay available.

## Heat-set inserts

Call `inspect_inserts` with the active revision. Read `counts`, then select a
receiver by `id` and `feature`. A site provides the world-space entry point,
insertion axis and status. Never infer pilot dimensions from M3 or the knurl
OD. Supply measured pilot diameter and length together for one specification.
This example tests hypothetical measurements against an existing build.

```json
{"revision":"…","id":"/insert-mount/base","feature":"mount","pilot_diameter":4.01,"pilot_length":0.6,"undersize":0.03,"clearance":0.05,"entry_diameter":4.1,"entry_depth":0.8,"native":true}
```

Use `trial_bore` instead of the entry pair for a straight hole. Compare
`fit` with `trial.fit` and report the limiting clearance and remaining body
interference. `native` intersects the cold pilot with the **current** receiver
only. A trial cannot prove wall thickness, retention or seating in the real
print. No command here changes the project. Use an explicit edit or design
proposal and re-check the new revision.

### Calibration and CLI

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

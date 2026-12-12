# Desktop and MCP

The installed app is available for Linux and macOS, with its own Python and CAD
runtime. Its stable input is an importable [Project](project.md). The app builds
geometry in a Python worker; the viewport and MCP tools inspect that same live
session.

## Launch arguments

```sh
cadkit-desktop --project-dir /path/to/enclosure --project enclosure:PROJECT
```

On macOS, use the executable inside the installed application, for example:

```sh
"$HOME/Applications/CadKit.app/Contents/MacOS/CadKit" \
  --project-dir /path/to/enclosure --project enclosure:PROJECT
```

| Argument | Meaning |
| --- | --- |
| `--project-dir PATH` | Project directory used for imports, watching and session identity |
| `--project MODULE:ATTRIBUTE` | Importable Project reference; default `project:PROJECT` |
| `--python PATH` | Use a custom Python containing `cadkit-py[desktop]` and project dependencies |
| `--mcp` | Run the installed executable as the stdio MCP bridge to an already open app |

Launching an installed app without an explicit project opens its editable
starter project. Installed apps otherwise use bundled Python unless overridden.
A project using additional packages or a `src/` package layout may need a custom
Python environment with the project installed.

## Object identity and rebuilds

Part names identify manufacturing definitions. Component IDs identify installed
instances; one Part can have several instances or no installed instance.
Assembly paths use URL-encoded names and must be unique among siblings.
Renaming or reparenting an object changes its identity.

Python changes trigger a fresh worker. Only a successful build replaces the
current geometry and revision. A failed build keeps the last working model,
so visible geometry does not establish that an edit succeeded. Geometry tools
require the current revision returned by `get_state`.

Unchanged declarative projects reuse native parts, built-in hardware and
display meshes from a persistent disk cache. Source, declared inputs, variants
and runtime changes invalidate the native revision. A rebuilt part can reuse
its display mesh when its local geometry is identical.
Set `CADKIT_GEOMETRY_CACHE=0` to disable both caches. See the location,
limits and deterministic-builder contract in
[native caching](../contributing/performance.md#persistent-native-geometry).

`get_state.performance` reports build phases, slow parts/features, scene transfer,
viewport timings, native and display cache hits/misses and peak worker memory. See [performance diagnostics](../contributing/performance.md)
for field definitions and a repeatable benchmark command.

## MCP connection

Open the app and use its **plug icon** to copy the configuration for that exact
session. The bridge uses standard MCP over stdio and attaches to an already
open app; it does not start a second project or launch the desktop.

The MCP resource `cadkit://state` returns the same JSON state as `get_state`.
Tool responses omit triangle buffers. The installed app's `--mcp` entry needs
no separate Node installation.

The tables below summarize the public schemas. The connected server's
`tools/list` response is the machine-readable schema for your installed version.
`revision` is a nonempty build-revision string, `ids` means live component or
assembly paths, and `parts` means manufacturing Part names.

## Inspection and selection tools

| Tool | Arguments | Behavior |
| --- | --- | --- |
| `get_state` | Optional `summary`, `query` | Full project and view by default. Summary returns target, Python, status, revision, selection, agents and user feedback. Query adds the first 100 component IDs and Part names matching a case-insensitive path or Part substring and the total `matchCount`. |
| `wait_for_build` | Optional `afterRevision`, `waitSeconds=30` (0–45) | Wait for the current viewport to render a successful build, optionally requiring a different revision. Check `ready`, `timedOut` and `status`. A failed build may retain an old revision. |
| `inspect` | Optional `ids` (up to 100) or `part` | Inspect explicit objects/Part or the current selection |
| `select` | `revision`; either `ids` (up to 2) or `part` | Change selection; empty IDs clear it |
| `visibility` | `revision`, `action`: `show` / `hide` / `isolate`, `ids=[]` | Show/hide objects or descendants; isolate toggles the selected set |
| `highlight` | `revision`, `ids` (up to 100), `color="#f1c789"` | Replace independent colored bounds; empty IDs clear highlights |
| `measure` | `revision`, exactly two `ids`, `show=true` | Whole-object minimum clearance; optionally selects the pair and shows the dimension |

Repeating `isolate` on the same expanded set restores previous visibility.
Switching isolate targets keeps the original state to restore. `show` with no
IDs exits isolation and reveals everything. Eye/show/hide changes made during
isolation are temporary.

Native measurements include closest points. A measurement involving meshes is
labelled approximate and has no invented analytic face information. A zero gap
can mean contact **or overlap**; use validation to distinguish them.

## Design review

Choose **Faces** or **Edges** in the viewport. Shift-click a second surface
or edge to measure the pair. Send an instruction with the selection to make
the text and picked geometry available to connected agents in recent actions.
The part source location identifies the body builder when available. Hole
site matches use geometry and installed frames. An arbitrary boolean operation
may have no named feature. Picking uses the visible surface position and
resolves the nearest native entity. Inspect the outline at ambiguous boundaries.

| Tool | Arguments | Behavior |
| --- | --- | --- |
| `query_geometry` | `revision`, `id`, `kind` (face or edge), optional `geometry`, `radius`, `offset`, `limit` | Page through up to 100 native entities per call. Filter by type or radius in mm. |
| `select_geometry` | `revision`, one or two `targets`, optional `show` | Each target gives an installed component `id`, `kind` and either a zero-based `index` or `near` world point. Measures surface gap, parallel-axis pitch and signed parallel-plane offset where defined. |
| `save_requirement` | `revision`, `rule`, optional `replace` | Save a named test or explicitly update one. |
| `remove_requirement` | `revision`, `name` | Delete one named test. |
| `check_requirements` | `revision` | Reload the project file and recalculate readings. |
| `design_inputs` | `revision` | Read scoped typed inputs with units, bounds and current values, numeric module literals and variants. |
| `plan_design` | `revision`, typed `file`, `values` | Predict local builds, restarts, reuse and occurrence moves without building a scene or saving a proposal. |
| `propose_design` | `revision`, `name` and one of `file` with `values`, `selection` or `combine` | Build an alternative in a separate Python worker. Return its ID, changed components, installed volume by material and requirement readings. |
| `compare_proposals` | `revision`, `id`, optional `against` | Compare with the live model or another proposal, with linked navigation. |
| `discard_proposal` | `revision`, `id` | Discard the calling agent's proposal. |

Geometry indices expire after each build. Saved rules refer to installed
component paths. Open **Design review** to set limits, or choose **Save check**
on a fit probe to keep its exact participants and sampling parameters. Each
rule has a unique `name`, `ids`, `metric` and a nonnegative `limit`. Use
`min_gap` with the same ID order and optional `travel` and `steps` as a fit probe.
Any overlap above the probe tolerance fails this check. Use one component
for `max_x`, `max_y`, `max_z` (installed dimensions in mm) or `max_volume`
(mm³). Meshes, missing parts and nominal envelopes leave checks unverified.

Select two circular edges or cylindrical faces matching distinct named hole
sites and choose **Save pitch** to preserve their axis spacing. A `pitch`
rule uses a nominal `limit` and a `tolerance` in mm. Its two `ids` may be
identical. Each corresponding `sites` entry gives a feature `name` and a
zero-based `site` from `feature_matches`. The check resolves the cylinders on
each build. Missing sites, ambiguous matches and nonparallel axes leave the
result unverified. Select the reading to highlight the current geometry.

The app repeats up to 64 rules on each build and variant activation. The file
`cadkit-requirements/MODULE--ATTRIBUTE.json` contains `version` 1 and a `rules`
array. Commit it with the source to use the same checks in another checkout.
Check `get_state.review.error` for file errors and `review.results` for readings.
Selecting a gap rule reopens its limiting sample. A sampled path can miss
interference between positions. These checks are independent of export validation.

In **Proposals**, choose **New** to try up to 32 inputs from a single
[typed design file](design-parts.md#incremental-design-inputs), uppercase
numeric literals from one Python module, or a variant selection. For a typed
file use **Plan** before **Build**. MCP clients can send the following to
`plan_design` for the TF-300 example, substituting the current revision and
the file returned by `design_inputs`.

```json
{"revision":"…","file":"turbofan/dimensions.cadkit.json","values":{"hp_fit.radial_clearance":0.3}}
```

Add a `name` for `propose_design`. The plan and the proposal's actual `rebuild`
return `build`, `resume` and `reuse` lists keyed by first occurrence or hardware
ID, plus `definitions` with reasons and the restart feature. `moved` lists
occurrences with changed frames and can overlap a rebuild. A missing or
damaged cache may require extra work. Plans do not validate fit or run geometry
checks. A typed trial reads the existing cache and keeps new geometry private.
The proposal also reports worker time in seconds and cache status.

The app runs the same trusted project code in a separate process with the same filesystem
access. Keep project builders free of side effects. There can be two concurrent
builds and six proposals. Change the left comparison to another proposal or
choose **Overlay**. **Combine** builds a fresh proposal for compatible edits
to the same file. Volume totals cover installed manufactured occurrences,
excluding purchased parts. Slicing may give different material usage.

**Apply** requires desktop confirmation. After checking the source and file digest, a typed proposal merges the
reviewed values into its project-local `*.cadkit.json` file atomically. Python
literal proposals edit only their reviewed literals. Variant changes
switch the active choices. A new build, a requirement edit or closing the
project clears proposals. Saved values and requirements persist across sessions.

## Fit probes

| Tool | Arguments | Behavior |
| --- | --- | --- |
| `probe_fit` | `revision`, `ids`, optional `travel`, `steps=8`, `track`, `show=false` | Compare the first component against each remaining component. Supply a world translation in mm to sample a straight path. |
| `clear_fit_probe` | `{}` | Close the shared preview. |

Use 1–16 explicit native solid obstacles and 1–20 steps. A path includes
both endpoints, so the pair count is `(steps + 1) × obstacles`, limited to
64. Omitting travel tests the installed pose once. Each sample returns the
offset and pairs ordered by largest common volume then smallest distance.
`worst` is the zero-based index of the most restrictive sample.

A pair reports gap in mm and overlap in mm³. The contact thresholds are
10⁻⁷ mm for distance and 10⁻⁵ mm³ for volume. Overlaps include a bounding
box. Other results include closest points. Raw overlap can be intentional.
Consult the declared mechanical interfaces. Results cover only the sampled
positions and named obstacles. A component listed in `envelope_ids` represents
a nominal envelope and leaves physical fit unverified.

Set `track` to a short name to retain the first readings as a baseline. Use
the same agent, name, IDs and offsets after a rebuild. Each pair includes its
own `before` reading. Check `baselineRevision` and `baselineEnvelopeIds` before
comparing. The app keeps up to eight named studies per agent in the project
session. Repeating a name with different IDs or samples is rejected.

With `show:true`, the installed 3D view shows the limiting pair and a
translucent preview of the first component. The strip uses green for gap,
amber for contact and red for overlap. Selecting a sample updates
`get_state.fitProbe` and records a `fit_sample` action. Rebuilding clears
the probe. Visibility, selection, camera and source geometry stay unchanged.

## Camera and annotations

| Tool | Arguments | Behavior |
| --- | --- | --- |
| `camera` | Optional `preset`, `fit`, `zoom`, or `pose` | Read/change the live camera; zoom is an absolute scale |
| `annotate` | `revision`, `id`, optional `text`, `target`, `point`, `from`, `offset`, `space`, `color` | Add or replace a Markdown annotation with the given ID |
| `clear_annotations` | Optional `id` | Remove one annotation or all when omitted |
| `screenshot` | `target="viewport"` (`viewport` / `window`), `max_width=1600` (320–2400) | PNG image of the live viewport or app including notes |

Camera presets are `iso`, `front`, `rear`, `left`, `right`, `top`, and `bottom`.
A camera pose has XYZ `position`, unit `quaternion` in `[x,y,z,w]` order, XYZ
`target`, and `zoom` between 0.001 and 10000. `fit` frames visible geometry.

Annotations require a `target` or `point`. `id` is 1–80 characters and `text`
is Markdown up to 8000 characters. Colors are six-digit hex strings. World
coordinates use millimetres; screen points use `[x,y,0]` with x/y in [0,1]
and the origin at the viewport's top left. Target annotations use world space.
`offset=[dx,dy]` is a screen-pixel displacement, each value between -5000 and
5000, and overrides `from`.

Target-only notes follow stable IDs across successful rebuilds. Explicit
coordinate notes and highlights clear on rebuild. All notes are session-only;
record durable design decisions in the project's source or documentation.

## Mechanical tools

| Tool | Arguments | Behavior |
| --- | --- | --- |
| `mechanical_report` | `revision`, optional `parts` (1–100), `scan_collisions=true` | Validate the installed model, optionally scoped to a print set |
| `inspect_connection` | `revision`, `kind`, `id` | Inspect a `joint`, `interface`, or `fastening` using its mechanics ID |
| `select_connection` | `revision`, `kind`, `id`, `focus=false` | Select and highlight relationship participants |
| `set_hardware_view` | `revision`, optional `mode` and `previewProgress` | `all`, `hidden`, or `selected` hardware; preview position from 0 to 1 |

Return hardware `previewProgress` to zero for installed-geometry measurements.
The preview is presentation, not a proof of an insertion path. Report status
and its limits are defined in [mechanical validation](mechanics.md).

## Assembly guides

Guides attached to the main assembly or nested assemblies appear in **Guides**.
Select steps or play the sequence; **Print** exports PDF, HTML and SVG drawings.
The viewer reveals parts in installed positions, preserving the model geometry.

| Tool | Arguments | Behavior |
| --- | --- | --- |
| `show_guide` | `revision`, `guide`, optional `step` | Select a guide and step ID from `get_state.guides`; omit step for preparation |
| `close_guide` | `{}` | Leave the guide and restore normal visibility |

See [assembly guides](../how-to/assembly-guides.md) for the code contract and
print export. `get_state.guide` identifies the active guide and step.

## 3D cutaway, rebuild diff, and live agent presence

Use **3D cutaway** in the viewport toolbar (or the `clip` MCP tool) for live
stencil-capped 3D clipping without modifying model geometry. `mode: "cutaway"`
cuts a 90° corner quadrant (intersection of active planes); `mode: "slice"`
cuts half-spaces (union). `caps` toggles solid object-colored cut faces.

Every rebuild automatically diffs the new snapshot against the previous build
(or a pinned baseline). Added (`+`), modified (`~`), and removed (`−`) items
appear in the navigator with a **Changed** filter chip, and the viewport offers
instant zero-rebuild **Before** (`B`), **After**, and translucent CAD-edge
**Ghost** (`G`) comparison modes.

| Tool | Arguments | Behavior |
| --- | --- | --- |
| `clip` | optional `enabled`, `mode` (`cutaway` \| `slice`), `caps`, `x`/`y`/`z` (`{enabled, offset, flip}`) | Configure live 3D cutaway or clipping planes in world mm; omit arguments to read `get_state.clip` |
| `compare` | optional `mode` (`off` \| `before` \| `ghost`), `pin`, `changedOnly` | Read `get_state.diff` / `get_state.compare` or switch instant Before/After/Ghost comparison and Changed filter without rebuilding |
| `set_focus` | `active=true`, `status` (≤ 80 chars), optional `ids`, `step`, `total`, `focus=false` | Pin the live 3D cursor and status strip (with milestone progress) while editing Python outside MCP; pass `active=false` to clear |
| `feedback` | optional `prompt` (≤ 80 chars), `ids`, `waitSeconds` (0–60), `ack`, `clearPrompt` | Read mid-run user thumbs-up/down votes and recent viewport actions, acknowledge read IDs, or post a quick thumbs-up/down visual check-in prompt |

Each stdio client has a distinct identity, even if two clients report the
same name. A tool's optional `agent` argument (1–40 characters) or the server's
`CADKIT_AGENT_NAME` sets a shared, stable identity across invocations. The
argument takes precedence. The source helper accepts `--agent` and otherwise
uses the configured name or a short hash of the T3 or Codex thread ID when
available. `get_state.agent` describes the caller and shared controls.
`get_state.agents` lists recent callers (60 seconds), active work and the
chosen presenter. This reports activity rather than open transport connections.

Each agent owns its cursor, focus, prompt and acknowledgements. Feedback and
build waits leave other commands available. A prompt stays open after its
wait expires. Replacing or clearing it, taking over or rebuilding cancels
the pending wait. A note added after the vote marks the vote unread again.
Pinned focus follows matching component IDs across builds.

Tool activity accepts an optional short `reason` string (≤ 80 chars)
displayed on the live 3D agent cursor, viewport presence strip, and **Activity**
popover. Activity also records focus milestones and prompts. Click a targeted
entry to revisit matching components in the current build.

Use the camera beside an agent in **Activity** to follow only that agent.
Click it again to follow everyone, or turn off **Follow** to stop all agent
camera moves. Dismissing the presenter turns Follow off. `get_state.agent.follow`
reports whether CadKit follows the caller. `agent.followAuthor` names the
chosen presenter, or is null when no single agent is selected. Other agents
retain their cursors and can post notes. **Take over** (`Esc`) pauses
view-mutating agent calls for 10 s while keeping read-only queries responsive.
User thumbs-up/down votes, optional quick notes, recent viewport actions, and
user-authored 3D annotations are surfaced in `get_state.user`.

## Slicing tools

| Tool | Arguments | Behavior |
| --- | --- | --- |
| `slicer_settings` | `{}` | Read configured executable, profiles and readiness |
| `prepare_parts` | `revision`, `parts` (1–100), optional `validation_override` | Export print-oriented STLs and open the slicer for manual setup |
| `slice_parts` | `revision`, `parts` (1–100), optional `validation_override` | Export and start a headless job using saved profiles; returns a job ID |
| `slice_status` | Optional job `id` | Read a job, or list jobs when omitted |
| `cancel_slice` | Job `id` | Cancel the running job and slicer process |
| `open_in_slicer` | Job `id` | Open completed artifacts for review |

Configure executable/profile paths in the app's Print panel; MCP cannot change
them. An override is an explicit 3–1000 character review reason preserved with
the exported validation report. Read the mechanical findings first.

A job uses one filament profile and retains its chosen revision and settings.
Registry quantities multiply separate Part estimates, not packed-plate time.
No tool submits a print. Job files persist under
`PROJECT/build/desktop-slices/JOB_ID/`; the live job list lasts for the session.

## Protocol boundaries

The MCP bridge uses a private, authenticated local socket scoped to the current
user, project directory and Project reference. It exposes the validated tools
above, not arbitrary Python, JavaScript, or shell execution.

The app's internal `python -m cadkit.desktop --project ...` worker uses one JSON
request per line and methods `scene`, `measure`, `mechanical_report`,
`export_part`, and `export_parts`. This worker protocol carries geometry for
the desktop and is an implementation boundary, not the supported external-agent
interface. External clients should use MCP.

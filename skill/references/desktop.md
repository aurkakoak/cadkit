# Review geometry and note placement

Use the live tool schemas for complete arguments. Read this module when a review
needs section conventions, coordinate annotations or lifecycle details.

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
fit. Check `mechanical_report` for allowed overlaps and use project tests for
permanent requirements.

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

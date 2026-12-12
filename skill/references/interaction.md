# Shared review

## Connect

Use registered CadKit MCP tools or the consumer's documented MCP helper. The
server attaches to an open app; it does not launch it. For missing tools or a
failed connection, use [recovery](recovery.md).

Read `get_state`: confirm `projectDir`, `reference`, ready build status and
`revision` match the intended checkout/worktree. For “this part”, resolve the
live selection, then `inspect`. With no selection, use an explicitly named target
or ask which item is meant. A Component ID identifies an installed occurrence;
a Part name identifies its manufacturing definition, possibly with many or no
installed occurrences. Use returned IDs and the current revision, not labels.
Read the connected tool schemas for arguments; refresh state after stale-revision errors.

For a large project, start with `get_state({"summary":true})`. Find occurrences
with `get_state({"query":"bearing"})` and narrow the search when `matchCount`
exceeds 100. Use full state for the tree, mechanics, visibility or diff.

Check `geometrySelection` and recent `geometry_instruction` actions for
pointed-at faces, edges and written instructions. Check `review` for existing
requirements and open proposals. [Spatial review](desktop.md#faces-edges-and-spatial-instructions)
covers native references and [design alternatives](desktop.md#requirements-and-proposals)
covers saved checks and independent experiments.

## Share the viewport

Each stdio connection gets an identity. If multiple agents use one connection,
pass a distinct, short `agent` value such as `"Mount"` or `"Travel"` on **every**
call, including reads, acknowledgements and cleanup. With the source client,
use the same `--agent NAME` across invocations. Check `agent.author` for your
display name and `agents` for other recent work.

Keep one presenter when several agents share the model. The user can choose
one in **Activity**. Check `agent.followAuthor` and respect `agent.follow:false`
by leaving the camera alone. Reviewers can read
`inspect`, use `probe_fit` or `measure` with `show:false`, and pin their own
`set_focus` without framing. Camera, visibility, highlights, note IDs and fit
preview are shared. Prefix note IDs with a task name. Never clear another
reviewer's notes. Respect Take over and any new user selection.

## Show the finding

Prefer a few attached notes explaining the finding, evidence and decision or
next action. Distinguish measurements from assumptions and unknown interfaces.
Stable task-specific note IDs let you revise your findings without duplicates;
keep the user's other annotations.

| Need | Tool and behaviour |
| --- | --- |
| Inspect specific geometry | `query_geometry` lists native faces and edges. `select_geometry` resolves one or two references and measures installed offsets or pitch. |
| Keep a clearance or size limit | `save_requirement` persists a named check. Verify `review.results` after each build. |
| Explore an alternative | `design_inputs` then `propose_design` builds a dimension or variant change separately. Present with `compare_proposals`. |
| Present findings together | `present_review` upserts target-attached notes, highlights participants and preserves selection and unrelated notes. Default focus reveals and frames participants; `focus:false` preserves camera and visibility. |
| Inspect a hidden interface or hole alignment | `clip` opens a live stencil-capped 3D cutaway or slice without modifying geometry; `section_view` shows native 2D sections or wireframe projections with shared notes. Read [2D geometry](desktop.md#2d-geometry) for plane conventions and limits. |
| Compare against the previous build | `compare` toggles instant zero-rebuild `before`, `ghost` (translucent CAD-edge overlay of previous modified/removed parts), or `off`, pins a baseline, or filters `changedOnly`. |
| Point out an object | `highlight` preserves selection; use `select` when changing selection serves the task. |
| Pin work-in-progress intent | `set_focus` anchors the 3D cursor and status strip (with optional `step`/`total` counts) while editing Python outside MCP; clear with `active:false` when done. |
| Check or invite mid-run feedback | `feedback` reads user thumbs-up/down votes and recent viewport actions, acknowledges handled IDs, or posts a concise thumbs-up/down check-in `prompt` (with optional `waitSeconds`). |
| Check native fit or insertion | [`probe_fit`](desktop.md#fit-probes) distinguishes contact, raw overlap and gap. Sample a translation before editing. Use `show:true` to let the user step through the positions. |
| Show a clearance | `measure` between two installed Component IDs returns whole-object minimum distance. `show:true` selects them and displays a dimension; `show:false` preserves selection. Zero can mean contact or overlap; use geometry checks for interference. Label mesh approximations. |
| Attach one finding or draw an arrow | `annotate`; see [note placement](desktop.md#note-placement) for coordinates and lifetime. |
| Inspect the view | `screenshot`; view the returned image or saved PNG before drawing visual conclusions. |

`visibility.isolate` toggles isolation: repeating the expanded target set restores
prior visibility. Check existing isolation first. `show` with no IDs reveals all.
`camera.fit` frames visible objects; save the returned pose for a temporary view.
Zoom is an absolute scale. Leave a useful, legible view when presenting findings.

For attachment or hardware questions, use [mechanics](mechanics.md). For
fabrication drawings or unsupported analysis, another tool may fit better than
the native review view. Do not infer exact dimensions from pixels.

## Show before edit

Keep the viewport legible throughout a multi-step Python edit instead of leaving
the user watching silent rebuilds:

1. **Orient first (before editing Python):** call `select_connection` or
   `highlight` (and `clip` when inspecting an internal feature) on the target
   area, then call `set_focus` with a concise status, target `ids`, and
   `step`/`total` counters so the user sees what is about to change before code
   edits begin. Pass a short `reason` (<= 80 chars) on MCP calls so the live 3D
   cursor explains each step.
2. **Edit and watch for mid-run steering:** between edits, check
   `get_state.user` (`unreadFeedback`, `recentActions`, and `userAnnotations`)
   or call `feedback()`. React immediately to any thumbs-down vote, user note,
   or section cut, then acknowledge handled feedback with `feedback({ ack })`.
3. **Verify the change.** Save the revision before editing. After saving, call
   `wait_for_build` with that value in `afterRevision`. Require `ready:true`.
   On timeout check the build status. On error diagnose the failed build.
   Inspect `get_state.diff` against the expected change and re-run relevant
   probes and checks. Another agent's edit can also advance the revision.
   Show subtle changes with `clip` or `compare({"mode":"ghost"})`.
4. **Invite quick visual sign-off:** for fast mid-run checks ("M4 flange spacing
   look ok?"), use `feedback({ prompt, ids })` to encourage a one-click
   thumbs-up/down in CadKit rather than long back-and-forth text. Reserve complex
   trade-off questions for chat. A timeout leaves the prompt open. A rebuild
   cancels it. Check for follow-up notes before finishing, close your pending
   prompt with `feedback({"clearPrompt":true})` and clear your milestone with
   `set_focus({"active":false})`.

## Verify an edit

Edit through the [modelling guide](agent-guide.md), then confirm a successful
new build and revision. Failed rebuilds retain old geometry; a visible model
alone does not verify the edit. Re-resolve affected IDs and refresh measurements
and notes. A retained target-attached note does not make its old evidence current.
Sections clear on rebuild; regenerate them if still useful. Inspect a screenshot
to check the changed geometry and the legibility of the review.

Notes are session-only. Save requested durable decisions in consumer source or
documentation. Keep the chat handoff concise and refer to findings shown in the app.

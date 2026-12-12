---
name: cadkit
description: Model, inspect and review CadKit CAD projects in the app; edit CadQuery parts and assemblies, check fit, export, render and slice. Use for CadKit setup or CadQuery adoption when requested.
---

# CadKit

Use the consumer's existing project, commands and configured runtime. Read its
local workflow guide when resolving paths or conventions; setup is not a routine
prerequisite. An explicit development-source configuration takes precedence over
an older trial receipt. Keep frozen releases unchanged.

For spatial questions and design reviews, prefer showing findings on the model
with attached notes, measurements and useful views. Chat can summarise decisions.
This is a preference, not a tool quota; use other analysis or artifacts when they
better answer the task. Discussing a possible edit does not authorise implementing it.

When working in the open app, read [Shared review](references/interaction.md)
before a multi-step edit. Keep a stable agent name, show the target while
editing, check for feedback and verify the rendered revision. Check available
tools first when the project pins an older release.

Check `geometrySelection` and recent spatial instructions before interpreting
a user's pick. Read `review` for existing checks. For design alternatives, use
[proposals](references/desktop.md#requirements-and-proposals) to compare changes
against those checks before editing the live model.

| Task | Reference |
| --- | --- |
| Inspect selection, explain fit, review an edit in the app | [Shared review](references/interaction.md) |
| Create or edit geometry, parameters and assemblies | [Modelling](references/agent-guide.md) |
| Declare or validate joints, contact and hardware | [Mechanics](references/mechanics.md) |
| Size or test heat-set inserts | [Pockets](references/manufacturing-features.md#heat-set-inserts) and [inspection](references/desktop.md#heat-set-inserts) |
| Export, render or slice | [Fabrication and rendering](references/workflows.md) |
| Install or change the runtime | [Setup](references/install.md) |
| Adopt an existing CadQuery project | [Adoption](references/migration.md) |
| MCP, app connection or build failure | [Recovery](references/recovery.md) |

A failed connection is an error to remedy, not a completed review. Try the
applicable recovery; if user action is necessary, provide exact instructions
and identify what remains unverified.

import { z } from "zod";

const vector = z.tuple([
  z.number().finite(),
  z.number().finite(),
  z.number().finite(),
]);
const revision = z
  .string()
  .min(1)
  .describe(
    "Build revision returned by get_state. Stale geometry commands are rejected.",
  );
const ids = z.array(z.string().min(1)).max(100);
const color = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .default("#f1c789");
const conceptKind = z.enum(["joint", "interface", "fastening"]);
const clipPlane = z.object({
  enabled: z.boolean().optional(),
  offset: z.number().finite().optional(),
  flip: z.boolean().optional(),
});
const agent = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .optional()
  .describe(
    "Stable, distinct short name for this agent when sharing a client. Use the same name on every call, including feedback and focus cleanup.",
  );
const reason = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .optional()
  .describe(
    "Optional short status label shown on the live AI cursor and presence bar.",
  );
const validationOverride = z
  .string()
  .trim()
  .min(3)
  .max(1000)
  .optional()
  .describe(
    "Explicit reason for exporting despite assembly failures; saved with the artifact report. Read mechanical_report first.",
  );
const designValues = z.record(
  z.string(),
  z.union([
    z.number().finite().min(-1e12).max(1e12),
    z.boolean(),
    z.string().max(4096),
  ]),
);
const label = z.string().trim().min(1).max(80);
const kind = z.enum(["face", "edge"]);
const target = z.object({
  id: z.string().min(1),
  kind,
  index: z.number().int().nonnegative().optional(),
  near: vector.optional(),
});
const requirement = z
  .object({
    name: label,
    ids: ids.min(1).max(17),
    metric: z.enum([
      "pitch",
      "min_gap",
      "max_x",
      "max_y",
      "max_z",
      "max_volume",
    ]),
    limit: z.number().finite().nonnegative(),
    tolerance: z.number().finite().nonnegative().optional(),
    sites: z
      .array(
        z.object({
          name: z.string().min(1),
          site: z.number().int().nonnegative(),
        }),
      )
      .length(2)
      .optional(),
    travel: vector.optional(),
    steps: z.number().int().min(1).max(20).optional(),
  })
  .strict();

const rawDefinitions = {
  inspect_inserts: {
    description:
      "Audit declared heat-set receivers and installed entry axes. Optionally provide a measured pilot_diameter and pilot_length together for one spec, undersize (CAD minus printed diameter) and desired diametral clearance in mm. With id and feature, compare a straight trial_bore or a stepped entry_diameter and entry_depth against the current pocket. Returns a suggested entry when feasible. native=true also intersects the pilot with each CAD body at the cold start. Does not edit geometry or verify heat installation or retention.",
    schema: z.object({
      revision,
      id: z.string().min(1).optional(),
      feature: z.string().min(1).optional(),
      pilot_diameter: z.number().finite().positive().optional(),
      pilot_length: z.number().finite().positive().optional(),
      trial_bore: z.number().finite().positive().optional(),
      entry_diameter: z.number().finite().positive().optional(),
      entry_depth: z.number().finite().positive().optional(),
      undersize: z.number().finite().default(0),
      clearance: z.number().finite().nonnegative().default(0),
      native: z.boolean().default(false),
    }),
  },
  query_geometry: {
    description:
      "List installed native faces or edges for a component. Filter geometry (e.g. PLANE, CYLINDER, CIRCLE, LINE) or radius in mm. Returns zero-based revision-local refs, centres, axes, matching named hole sites and part builder source when available. Feature matches are geometric evidence only.",
    schema: z.object({
      revision,
      id: z.string().min(1),
      kind,
      geometry: z.string().optional(),
      radius: z.number().positive().optional(),
      offset: z.number().int().nonnegative().default(0),
      limit: z.number().int().min(1).max(100).default(25),
    }),
  },
  select_geometry: {
    description:
      "Resolve one or two native faces/edges by query_geometry ref or {id,kind,near:[x,y,z]} in installed world mm. Returns exact minimum, parallel-axis pitch or signed parallel-plane offset along the first normal where available. show=true highlights in the viewport. Re-query indices after every revision.",
    schema: z.object({
      revision,
      targets: z.array(target).min(1).max(2),
      show: z.boolean().default(false),
    }),
  },
  check_requirements: {
    description:
      "Reload and evaluate project requirements. Returns readings, pass/fail/unverified and available proposals. Sampled travel does not prove continuous clearance.",
    schema: z.object({ revision }),
  },
  save_requirement: {
    description:
      "Save a named project check to cadkit-requirements. min_gap uses 2–17 component IDs in probe_fit order, optional travel and steps, and fails any overlap. max_x/y/z limits one installed size in mm, max_volume limits one volume in mm³. For pitch, pass two IDs (can be the same part), two sites [{name,site},…] from feature_matches, limit as nominal axis spacing and tolerance in mm. Replace explicitly. Changing checks clears proposals.",
    schema: z.object({
      revision,
      rule: requirement,
      replace: z.boolean().default(false),
    }),
  },
  remove_requirement: {
    description:
      "Delete a saved project requirement by exact name. Clears proposals.",
    schema: z.object({ revision, name: label }),
  },
  design_inputs: {
    description:
      "Find editable typed scope.field inputs with units and bounds, numeric Python literals and variant choices. Use the exact file and names returned.",
    schema: z.object({ revision }),
  },
  plan_design: {
    description:
      "Preview a typed design edit before building geometry. Use a typed file and changed values from design_inputs. Returns predicted local builds, reuse, feature restarts, moved instances and reasons. No proposal or file changes.",
    schema: z.object({ revision, file: z.string(), values: designValues }),
  },
  propose_design: {
    description:
      "Build a named alternative in a separate process. Pass file and values from design_inputs, a variant selection, or combine two compatible dimension proposal IDs. Returns changed components, installed manufactured volume, checks and actual rebuild decisions for typed trials. Leaves source and view untouched. Expires on live rebuild or requirement edit.",
    schema: z.object({
      revision,
      name: label,
      file: z.string().optional(),
      values: designValues.optional(),
      selection: z.record(z.string(), z.string()).optional(),
      combine: z.array(z.string()).min(2).max(6).optional(),
    }),
  },
  compare_proposals: {
    description:
      "Open a linked 3D comparison of a proposal against the live model or another proposal (against). Only the desktop user can apply a proposal.",
    schema: z.object({
      revision,
      id: z.string(),
      against: z.string().optional(),
    }),
  },
  discard_proposal: {
    description: "Discard your own unaccepted proposal from this session.",
    schema: z.object({ revision, id: z.string() }),
  },
  show_guide: {
    description:
      "Open an assembly guide from get_state.guides. Omit step to show preparation; otherwise use a step ID. CadKit controls visibility, framing and reveal animation. Does not change assembly geometry.",
    schema: z.object({
      revision,
      guide: z.string().min(1),
      step: z.string().min(1).optional(),
    }),
  },
  close_guide: {
    description:
      "Return from the assembly guide to the model, restoring normal visibility.",
    schema: z.object({}),
  },
  present_review: {
    description:
      "Present concise findings as attached notes in the model and assembly tree. Upserts only the supplied note IDs, preserves other notes and selection, highlights participants, and optionally reveals and frames them. All targets are validated before changing the view. Prefer this for a visual design review; use annotate for free coordinate arrows.",
    schema: z.object({
      revision,
      notes: z
        .array(
          z.object({
            id: z.string().min(1).max(80),
            target: z.string().min(1),
            text: z.string().min(1).max(8000),
            color,
            offset: z
              .tuple([
                z.number().finite().min(-5000).max(5000),
                z.number().finite().min(-5000).max(5000),
              ])
              .optional(),
          }),
        )
        .min(1)
        .max(30)
        .refine(
          (notes) => new Set(notes.map((n) => n.id)).size === notes.length,
          "Note IDs must be unique",
        ),
      focus: z.boolean().default(true),
    }),
  },
  section_view: {
    description:
      "Generate a 2D section or wireframe projection from current installed native geometry and optionally show it in the app. Use component or assembly IDs from get_state. XY displays X/Y, XZ X/Z, YZ Y/Z; offset is the world coordinate along the omitted axis in mm. Projection includes all edges, including hidden edges. Curves are sampled at tolerance (mm), not exact drawing exports or proof of fit. show=false returns geometry without changing the view. Meshes are rejected explicitly.",
    schema: z.object({
      revision,
      ids: ids.min(1),
      mode: z.enum(["section", "projection"]).default("section"),
      plane: z.enum(["XY", "XZ", "YZ"]).default("XY"),
      offset: z.number().finite().default(0),
      tolerance: z.number().finite().min(0.001).max(1).default(0.05),
      show: z.boolean().default(true),
    }),
  },
  clear_section_view: {
    description:
      "Close the 2D review view, preserving notes, camera and selection.",
    schema: z.object({}),
  },
  clip: {
    description:
      "Configure live 3D clipping planes or a 90-degree corner cutaway in the viewport. Does not modify model geometry. Pass enabled=false to turn off; omit arguments to read the current clip state. mode='cutaway' removes one corner quadrant (intersection of active planes); mode='slice' cuts half-spaces (union). Each axis plane uses world mm offset; flip=false keeps <= offset, flip=true keeps >= offset.",
    schema: z.object({
      enabled: z.boolean().optional(),
      mode: z.enum(["slice", "cutaway"]).optional(),
      caps: z.boolean().optional(),
      x: clipPlane.optional(),
      y: clipPlane.optional(),
      z: clipPlane.optional(),
    }),
  },
  compare: {
    description:
      "Read the automatic rebuild diff or switch revision comparison modes in the viewport without rebuilding Python. Omit arguments to read compare state and diff summary. mode='before' shows the previous baseline revision; mode='ghost' overlays translucent previous geometry for modified and removed components on top of the current build; mode='off' returns to the live build. pin locks the current baseline across subsequent rebuilds; changedOnly filters the navigator to changed items.",
    schema: z.object({
      mode: z.enum(["off", "before", "ghost"]).optional(),
      pin: z.boolean().optional(),
      changedOnly: z.boolean().optional(),
    }),
  },
  set_focus: {
    description:
      "Pin your own live agent cursor and status strip while working outside MCP (for example editing Python source). Supply active=false to clear your own focus, or status (<=80 chars) with optional component/assembly ids, 1-based step and total milestone counts, and focus=true to frame targets when Follow is on. Does not modify model geometry.",
    schema: z
      .object({
        active: z.boolean().default(true),
        status: z.string().trim().min(1).max(80).optional(),
        ids: ids.optional(),
        step: z.number().int().min(1).max(20).optional(),
        total: z.number().int().min(1).max(20).optional(),
        focus: z.boolean().default(false),
      })
      .superRefine((p, ctx) => {
        if (p.active !== false && !p.status) {
          ctx.addIssue({
            code: "custom",
            message: "Supply status when active=true",
          });
        }
        if (p.step !== undefined && p.total !== undefined && p.step > p.total) {
          ctx.addIssue({
            code: "custom",
            message: "step cannot exceed total",
          });
        }
      }),
  },
  feedback: {
    description:
      "Read your own mid-run user thumbs-up/down feedback and recent viewport actions, acknowledge read feedback IDs, or post a quick thumbs-up/down check-in prompt in the viewport bar. Omit arguments to read unread feedback and recent user actions. Use prompt (<=80 chars) with optional target ids for fast visual sign-off; waitSeconds (0..60) optionally waits for an immediate thumbs-up/down click before returning. Keep complex design trade-offs in chat.",
    schema: z.object({
      prompt: z.string().trim().min(1).max(80).optional(),
      ids: ids.optional(),
      waitSeconds: z.number().min(0).max(60).default(0),
      ack: z.number().int().min(0).optional(),
      clearPrompt: z.boolean().optional(),
    }),
  },
  set_variants: {
    description:
      "Select design alternatives from get_state.project.variants. Builds or restores a cached configuration and returns its new revision. Unspecified choices retain their current values.",
    schema: z.object({ revision, selection: z.record(z.string(), z.string()) }),
  },
  mechanical_report: {
    description:
      "Validate native installed assembly collisions, Joint/Interface/Fastening contracts, fastener stacks and declared access. Returns revision-scoped findings, bounded intended contact, and explicit unverified coverage. Optional Parts restrict findings to a print set while retaining full assembly context. Does not establish loaded strength or every possible insertion path.",
    schema: z.object({
      revision,
      parts: z.array(z.string().min(1)).min(1).max(100).optional(),
      scan_collisions: z.boolean().default(true),
    }),
  },
  inspect_connection: {
    description:
      "Inspect a first-class joint, interface or fastening by its ID from get_state.mechanics: resolved component references, hardware stack, BOM and declared limits. These are engineering definitions; hardware previews do not change native geometry.",
    schema: z.object({ revision, kind: conceptKind, id: z.string().min(1) }),
  },
  select_connection: {
    description:
      "Select a Joint, Interface or Fastening in the app inspector and highlight its participants. Optional focus frames the relationship. Uses IDs from get_state.mechanics.",
    schema: z.object({
      revision,
      kind: conceptKind,
      id: z.string().min(1),
      focus: z.boolean().default(false),
    }),
  },
  set_hardware_view: {
    description:
      "Show all generated fasteners, hide them, or show only the selected fastening. previewProgress 0..1 displaces hardware along declared insertion offsets for presentation; 0 restores installed geometry. This is not an assembly-path proof. Reset to 0 for native measurements.",
    schema: z.object({
      revision,
      mode: z.enum(["all", "hidden", "selected"]).optional(),
      previewProgress: z.number().finite().min(0).max(1).optional(),
    }),
  },
  wait_for_build: {
    description:
      "Wait for a successful build displayed in the viewport. Pass afterRevision from before editing to require a different revision. Returns ready=false on build failure or timeout, even when old geometry remains. Does not block other agents.",
    schema: z.object({
      afterRevision: z.string().min(1).optional(),
      waitSeconds: z.number().min(0).max(45).default(30),
    }),
  },
  get_state: {
    description:
      "Use summary=true for a compact connection, selection and agent check or query to find component IDs by path or Part. Otherwise read the live UI: project, Parts, assembly tree, component IDs, first-class joints/interfaces/fastenings and hardware BOM (mechanics), selected connection/Part/objects, hardware display/assembly preview, validation, visibility, highlights, measurement, camera and annotations. Geometry is in world millimetres; no triangle payload.",
    schema: z.object({
      summary: z.boolean().optional(),
      query: z.string().trim().min(1).max(200).optional(),
    }),
  },
  inspect: {
    description:
      "Inspect component IDs or a Part definition, including material, print pose, bounds and volume. With no arguments, inspect the current UI selection.",
    schema: z.object({ ids: ids.optional(), part: z.string().optional() }),
  },
  select: {
    description:
      "Select up to two installed components, or a Part definition in the inspector. Empty IDs clear selection.",
    schema: z
      .object({
        revision,
        ids: ids.max(2).optional(),
        part: z.string().optional(),
      })
      .refine((p) => !(p.ids && p.part), "Choose IDs or a Part"),
  },
  visibility: {
    description:
      "Show, hide or solo component/assembly IDs. Isolate toggles: the same expanded IDs again restore previous visibility; switching targets retains the original visibility to restore. Eye/show/hide changes during solo are temporary. Show with no IDs exits solo and shows everything. Assembly IDs include their descendants. get_state.isolation reports active IDs and previousHidden, or null.",
    schema: z.object({
      revision,
      action: z.enum(["show", "hide", "isolate"]),
      ids: ids.default([]),
    }),
  },
  highlight: {
    description:
      "Highlight component or assembly bounds without changing the user's selection. Replaces previous highlights; empty IDs clear them.",
    schema: z.object({ revision, ids, color }),
  },
  camera: {
    description:
      "Read or change the live camera. Presets use Z-up world coordinates. fit frames visible objects; zoom is an absolute positive scale. pose restores a camera returned by get_state.",
    schema: z.object({
      preset: z
        .enum(["iso", "front", "rear", "left", "right", "top", "bottom"])
        .optional(),
      fit: z.boolean().optional(),
      zoom: z.number().min(0.001).max(10000).optional(),
      pose: z
        .object({
          position: vector,
          quaternion: z
            .tuple([z.number(), z.number(), z.number(), z.number()])
            .refine(
              (q) => Math.abs(Math.hypot(...q) - 1) < 0.01,
              "Quaternion must have unit length",
            ),
          target: vector,
          zoom: z.number().min(0.001).max(10000),
        })
        .optional(),
    }),
  },
  probe_fit: {
    description:
      "Test one native component against 1–16 obstacles (ids[0] moves, other IDs fixed). Distinguish gap, contact and raw solid overlap including permitted fits. Optionally sample a straight travel vector in world mm at steps+1 positions starting installed (64 pair samples max). Discrete samples cannot prove a clear path. Envelope geometry cannot verify physical fit. show=true opens an interactive ghost preview at the worst sample without changing geometry or selection.",
    schema: z.object({
      revision,
      ids: ids.min(2).max(17),
      track: z
        .string()
        .trim()
        .min(1)
        .max(48)
        .optional()
        .describe(
          "Pin this agent's first result by name. Repeat the same IDs and offsets after a rebuild for per-pair before readings. Check baselineRevision. Stores the last eight studies in this project session.",
        ),
      travel: vector.optional(),
      steps: z.number().int().min(1).max(20).default(8),
      show: z.boolean().default(false),
    }),
  },
  clear_fit_probe: {
    description: "Close the shared fit preview without changing the model.",
    schema: z.object({}),
  },
  measure: {
    description:
      "Calculate minimum clearance between two installed components using original CAD geometry. Returns closest points for native solids and marks mesh approximations. show=true also selects the pair and displays the dimension in the UI. Zero may mean contact or overlap.",
    schema: z.object({
      revision,
      ids: z.tuple([z.string(), z.string()]),
      show: z.boolean().default(true),
    }),
  },
  annotate: {
    description:
      "Add or replace a Markdown annotation card by ID. Supply target (component/assembly ID) to attach it to the model and assembly tree, or point for a free annotation. World coordinates are mm; screen coordinates are [0..1,0..1,0]. from positions the card in the same coordinate space; offset overrides it with [dx,dy] screen pixels from the anchor. Long text collapses with an expand control. Target-only notes follow stable IDs across rebuilds; explicit coordinate notes clear on rebuild.",
    schema: z
      .object({
        revision,
        id: z.string().min(1).max(80),
        text: z.string().max(8000).default(""),
        space: z.enum(["world", "screen"]).default("world"),
        point: vector.optional(),
        target: z.string().min(1).optional(),
        offset: z
          .tuple([
            z.number().min(-5000).max(5000),
            z.number().min(-5000).max(5000),
          ])
          .optional(),
        from: vector.optional(),
        color,
      })
      .superRefine((p, ctx) => {
        if (!p.point && !p.target)
          ctx.addIssue({
            code: "custom",
            message: "Supply a point or target ID",
          });
        if (p.target && p.space === "screen")
          ctx.addIssue({
            code: "custom",
            message: "Target annotations use world coordinates",
          });
        if (
          p.space === "screen" &&
          [p.point, p.from]
            .filter(Boolean)
            .some(
              (v) => v[0] < 0 || v[0] > 1 || v[1] < 0 || v[1] > 1 || v[2] !== 0,
            )
        )
          ctx.addIssue({
            code: "custom",
            message: "Screen coordinates must be [0..1, 0..1, 0]",
          });
      }),
  },
  clear_annotations: {
    description:
      "Remove one annotation by ID, or all annotations when omitted.",
    schema: z.object({ id: z.string().optional() }),
  },
  screenshot: {
    description:
      "Capture the live app or viewport, including annotations, as a PNG image the agent can view. Does not capture other applications.",
    schema: z.object({
      target: z.enum(["viewport", "window"]).default("viewport"),
      max_width: z.number().int().min(320).max(2400).default(1600),
    }),
  },
  slicer_settings: {
    description:
      "Read the slicer executable, selected profiles and readiness. Configure these in the app's Print panel.",
    schema: z.object({}),
  },
  slice_parts: {
    description:
      "Export named Parts in their print poses and start a headless slicer job using the app's saved profiles. Returns a job ID; poll slice_status for estimates/artifacts. Does not send to a printer.",
    schema: z.object({
      revision,
      parts: z.array(z.string()).min(1).max(100),
      validation_override: validationOverride,
    }),
  },
  prepare_parts: {
    description:
      "Export named Parts as print-oriented STLs and open them in the configured slicer for manual setup. No slicing or printing is started.",
    schema: z.object({
      revision,
      parts: z.array(z.string()).min(1).max(100),
      validation_override: validationOverride,
    }),
  },
  slice_status: {
    description:
      "Read a slicer job's progress, estimates, report and generated G-code/3MF paths; omit ID to list jobs.",
    schema: z.object({ id: z.string().optional() }),
  },
  cancel_slice: {
    description: "Cancel a running slice job and its slicer process.",
    schema: z.object({ id: z.string() }),
  },
  open_in_slicer: {
    description:
      "Open a completed job's sliced artifacts in the configured slicer application for review. Does not print.",
    schema: z.object({ id: z.string() }),
  },
};

export const definitions = Object.fromEntries(
  Object.entries(rawDefinitions).map(([name, def]) => [
    name,
    { ...def, schema: def.schema.extend({ reason, agent }) },
  ]),
);

export function validateCommand(method, params) {
  const definition = definitions[method];
  if (!definition) throw new Error(`Unknown operation: ${method}`);
  const parsed = definition.schema.parse(params ?? {});
  if (
    method === "propose_design" &&
    parsed.file?.endsWith(".py") &&
    Object.values(parsed.values ?? {}).some((v) => typeof v !== "number")
  )
    throw new Error("Python literals must be numeric");
  return parsed;
}

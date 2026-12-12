export interface RenderJob {
  id: string;
  directory: string;
  output: string;
  revision: string;
  mode: "image" | "animation" | "scene";
  phase: "exporting" | "running" | "complete" | "failed" | "cancelled";
  message: string;
  log: string;
}
import type { Shapes, decodeInstancedFormat } from "three-cad-viewer";
export type Theme = "dark" | "light";
export type Vector = [number, number, number];
export interface GuideStep {
  id: string;
  title: string;
  instruction: string;
  add: string[];
  fasten: string[];
  focus: string[];
  checks: string[];
  view: "iso" | "front" | "rear" | "left" | "right" | "top" | "bottom";
  installed: string[];
  visible: string[];
  active: string[];
  hardware: HardwareBomItem[];
}
export interface AssemblyGuide {
  schema_version: number;
  id: string;
  title: string;
  preparation: string[];
  tools: string[];
  initial: string[];
  steps: GuideStep[];
  frame: { origin: Vector; x: Vector; z: Vector };
}
export interface SectionView {
  revision: string;
  mode: "section" | "projection";
  plane: "XY" | "XZ" | "YZ";
  offset_mm: number;
  tolerance_mm: number;
  axes: [string, string];
  normal_axis: string;
  bounds: [[number, number], [number, number]] | null;
  components: { id: string; name: string; lines: [number, number][][] }[];
  limitations: string;
}
export interface Annotation {
  id: string;
  text: string;
  space: "world" | "screen";
  point?: Vector;
  target?: string;
  offset?: [number, number];
  from?: Vector;
  color: string;
  author?: string;
}
export interface CameraPose {
  position: Vector;
  quaternion: [number, number, number, number];
  target: Vector;
  zoom: number;
}
export interface CameraCommand {
  preset?: "iso" | "front" | "rear" | "left" | "right" | "top" | "bottom";
  fit?: boolean;
  zoom?: number;
  pose?: CameraPose;
}
export interface ClipPlane {
  enabled: boolean;
  offset: number;
  flip: boolean;
}
export interface ClipState {
  enabled: boolean;
  mode: "slice" | "cutaway";
  caps: boolean;
  x: ClipPlane;
  y: ClipPlane;
  z: ClipPlane;
}
export interface ClipCommand {
  enabled?: boolean;
  mode?: "slice" | "cutaway";
  caps?: boolean;
  x?: Partial<ClipPlane>;
  y?: Partial<ClipPlane>;
  z?: Partial<ClipPlane>;
}
export interface ViewportApi {
  camera(params?: CameraCommand): unknown;
  focus(ids: string[]): void;
  rectangle(): { x: number; y: number; width: number; height: number };
}
export interface SlicerSettings {
  bed:
    | ""
    | "Cool Plate"
    | "Engineering Plate"
    | "High Temp Plate"
    | "Textured PEI Plate";
  kind: "bambu" | "orca" | "prusa";
  executable: string;
  profile: string;
  machine: string;
  process: string;
  filament: string;
  price: string;
  currency: string;
  ready: boolean;
  missing: string[];
}
export interface SliceJob {
  id: string;
  revision: string;
  parts: string[];
  mode: "slice" | "prepare";
  phase: "exporting" | "running" | "complete" | "error" | "cancelled";
  directory: string;
  artifacts: string[];
  config: SlicerSettings;
  progress?: string;
  assembly_validation?: MechanicalReport;
  error?: string;
  report?: {
    totals: {
      filament_g: number | null;
      total_time_s: number | null;
      model_time_s: number | null;
      cost: number | null;
      copies: number;
    };
    parts: {
      name: string;
      quantity: number;
      filament_g_total: number | null;
      model_time_s_total: number | null;
      cost_total: number | null;
    }[];
  };
}
export interface Part {
  name: string;
  group: string;
  quantity: number;
  material: string;
  description: string;
  production: boolean;
  print_rotation: [number, number, number];
  design?: { manufacture?: { process: string } };
  print_frame?: { origin: Vector; z: Vector; x: Vector };
  notes: string;
}
export interface Component {
  id: string;
  name: string;
  kind: "component";
  group: string;
  part: string | null;
  material: string;
  color: string;
  geometry: "native" | "mesh";
  geometry_hash?: string;
  volume_mm3: number;
  bounds: [number[], number[]];
  size: number[];
  metadata?: {
    role?: string;
    fastening_id?: string;
    spec_id?: string;
    preview_offset_mm?: Vector;
    [key: string]: unknown;
  };
}
export interface Assembly {
  id: string;
  name: string;
  kind: "assembly";
  description: string;
  children: TreeNode[];
}
export type TreeNode = Component | Assembly;
export interface ViewportTimings {
  clone_seconds: number;
  decode_seconds: number;
  render_seconds: number;
  viewport_seconds: number;
  viewport_cached: boolean;
}
export interface BuildPerformance extends Partial<ViewportTimings> {
  stages_seconds: Record<string, number>;
  operations: { stage: string; name: string; seconds: number; calls: number }[];
  worker_ready_seconds?: number;
  worker_seconds?: number;
  serialize_seconds?: number;
  parse_seconds?: number;
  response_bytes?: number;
  peak_rss_bytes?: number | null;
  component_count?: number;
  native_component_count?: number;
  unique_native_shapes?: number;
  display_cache?: {
    hits: number;
    misses: number;
    writes: number;
    corruptions: number;
    bytes_read: number;
    bytes_written: number;
    unavailable?: boolean;
  } | null;
  geometry_cache?: {
    status: string;
    hits?: number;
    misses?: number;
    writes?: number;
    uncacheable?: number;
    corruptions?: number;
    bytes_read?: number;
    bytes_written?: number;
  };
  occt_threads?: number;
  assembly_threads?: number;
  activation_seconds?: number;
}
export interface Snapshot {
  inserts?: import("./InsertPanel").InsertReceiver[];
  review?: Review;
  guides?: AssemblyGuide[];
  revision: string;
  shapes: Shapes | Parameters<typeof decodeInstancedFormat>[0];
  tree: Assembly;
  components: Component[];
  build_seconds: number;
  performance?: BuildPerformance;
  cached?: boolean;
  geometry_revision?: string;
  source_generation?: number;
  mechanics?: Mechanics;
  project: {
    variants?: Record<
      string,
      { label: string; options: string[]; default: string; scope?: string }
    >;
    variant_selection?: Record<string, string>;
    name: string;
    description: string;
    units: string;
    parts: Part[];
    parameters: {
      name: string;
      value: unknown;
      unit: string;
      description: string;
    }[];
  };
}
export interface Measurement {
  revision: string;
  ids: string[];
  minimum_mm: number;
  center_distance_mm: number;
  center_delta_mm: number[];
  method: "native" | "mesh";
  points: [number[], number[]] | null;
}
export interface Status {
  phase: "idle" | "building" | "ready" | "error";
  message: string;
}
export interface ProjectTarget {
  projectDir: string;
  reference: string;
  python?: string;
}
export interface RecentProject extends ProjectTarget {
  id: string;
  name: string;
  lastOpened: string;
  pinned: boolean;
  thumbnail?: string;
  missing: boolean;
}
export interface ProjectChoice {
  directory: string;
  entries: (ProjectTarget & { label: string; file?: string })[];
  warnings?: string[];
  suggestedPython?: string;
  replaceRecentId?: string;
}
export interface ProjectSession extends ProjectTarget {
  id: string;
  sessionId: string;
}
export interface LauncherState {
  active: ProjectSession | null;
  recents: RecentProject[];
}
export interface FitReading {
  kind: "overlap" | "gap" | "contact";
  gap_mm: number;
  overlap_mm3: number;
}
export interface FitPair extends FitReading {
  id: string;
  before?: FitReading;
  points: [Vector, Vector] | null;
  bounds: [Vector, Vector] | null;
}
export interface FitProbe {
  track?: string;
  baselineRevision?: string;
  baselineEnvelopeIds?: string[];
  revision: string;
  author: string;
  ids: string[];
  envelope_ids: string[];
  samples: { offset: Vector; pairs: FitPair[] }[];
  worst: number;
  index: number;
}

export interface AgentControlState {
  follow: boolean;
  followAuthor: string | null;
  blockedUntil: number;
}
export interface AgentActivityEntry {
  id: number;
  phase: "start" | "done" | "error";
  author: string;
  method: string;
  label: string;
  detail: string;
  targetIds: string[];
  point: Vector | null;
  time: number;
}
export interface AgentState {
  colorIndex: number;
  author: string;
  activity: AgentActivityEntry | null;
  focus: AgentFocusState | null;
  prompt: FeedbackPromptState | null;
}
export interface AgentCursorState {
  colorIndex: number;
  author: string;
  label: string;
  anchor: Vector;
  active: boolean;
}
export type CompareMode = "off" | "before" | "ghost";
export type DiffStatus = "added" | "modified" | "removed";
export type ComponentDiffReason =
  "geometry" | "moved" | "size" | "material" | "part" | "color";
export interface ComponentDiff {
  id: string;
  name: string;
  reasons: ComponentDiffReason[];
  volumeDeltaMm3: number;
  movedMm: number;
  sizeDeltaMm: Vector;
  beforeMaterial: string;
  afterMaterial: string;
}
export interface ParameterDiff {
  name: string;
  before: unknown;
  after: unknown;
  unit: string;
}
export interface SceneDiff {
  baselineRevision: string;
  currentRevision: string;
  added: Component[];
  removed: Component[];
  modified: ComponentDiff[];
  byId: Record<string, DiffStatus>;
  modifiedById: Record<string, ComponentDiff>;
  connections: Record<string, DiffStatus>;
  parameters: ParameterDiff[];
  changedIds: string[];
  ghostIds: string[];
  totalChanged: number;
  summary: string;
}
export interface CompareState {
  available: boolean;
  mode: CompareMode;
  pinned: boolean;
  baselineRevision: string | null;
}
export interface AgentFocusState {
  author: string;
  status: string;
  targetIds: string[];
  point: Vector | null;
  step: number | null;
  total: number | null;
  updatedAt: number;
}
export interface FeedbackPromptState {
  id: number;
  author: string;
  prompt: string;
  targetIds: string[];
  point: Vector | null;
  createdAt: number;
}
export interface UserFeedbackEntry {
  author: string;
  id: number;
  vote: "up" | "down";
  note: string;
  targetIds: string[];
  connection: { kind: string; id: string } | null;
  revision: string | null;
  promptId: number | null;
  promptText: string | null;
  focusStatus: string | null;
  time: number;
}
export type AppEvent =
  | { type: "review"; review: Review; sessionId?: string }
  | ({ type: "status"; sessionId?: string } & Status)
  | { type: "scene"; scene: Snapshot; sessionId?: string }
  | { type: "render"; job: RenderJob; sessionId?: string }
  | { type: "slice"; job: SliceJob; sessionId?: string }
  | { type: "launcher"; state: LauncherState }
  | { type: "open-project"; choice?: ProjectChoice }
  | { type: "agents"; agents: AgentState[]; sessionId?: string }
  | ({ type: "agent-control"; sessionId?: string } & AgentControlState)
  | ({ type: "agent-activity"; sessionId?: string } & AgentActivityEntry)
  | {
      type: "user-feedback";
      entry: UserFeedbackEntry;
      sessionId?: string;
    };
declare global {
  interface Window {
    cadkit: {
      launcherState(): Promise<LauncherState>;
      chooseProject(): Promise<ProjectChoice | null>;
      openProject(
        target: ProjectTarget & { replaceRecentId?: string },
      ): Promise<LauncherState>;
      closeProject(): Promise<LauncherState>;
      createProject(
        template: "starter" | "bracket",
      ): Promise<LauncherState | null>;
      pinProject(id: string, pinned: boolean): Promise<LauncherState>;
      removeProject(id: string): Promise<LauncherState>;
      locateProject(id: string): Promise<ProjectChoice | null>;
      pickProjectPython(): Promise<string | null>;
      saveProjectPreview(params: {
        revision: string;
        manual?: boolean;
      }): Promise<void>;
      load(): Promise<{
        agents?: AgentState[];
        agentControl?: AgentControlState;
        scene: Snapshot | null;
        status: Status;
        projectDir: string | null;
        reference: string | null;
        launcher: LauncherState;
      }>;
      rebuild(): Promise<Snapshot>;
      warmVariants(revision: string): Promise<void>;
      viewportReady(
        metrics: ViewportTimings & { revision: string },
      ): Promise<void>;
      setVariants(
        values: Record<string, string>,
      ): Promise<{ revision: string; cached: boolean }>;
      measure(params: {
        revision: string;
        ids: string[];
      }): Promise<Measurement>;
      exportPart(
        name: string,
        validation_override?: string,
      ): Promise<unknown | null>;
      exportGuide(
        revision: string,
        guideId: string,
      ): Promise<{ pdf: string } | null>;
      mechanicalReport(params: {
        revision: string;
        parts?: string[];
        scan_collisions?: boolean;
      }): Promise<MechanicalReport>;
      openLink(url: string): Promise<void>;
      design(method: string, params: object): Promise<any>;
      renderAction(action: string, params?: object): Promise<any>;
      slicerSettings(): Promise<SlicerSettings>;
      saveSlicer(
        values: Pick<SlicerSettings, "kind" | "price" | "currency" | "bed">,
      ): Promise<SlicerSettings>;
      pickSlicerFile(key: string): Promise<SlicerSettings>;
      slicerAction(method: string, params: object): Promise<any>;
      revealSlice(id: string): Promise<string>;
      copyMcpConfig(): Promise<{ copied: boolean }>;
      setAgentFollow(
        enabled: boolean,
        author?: string | null,
      ): Promise<AgentControlState>;
      dismissAgent(author: string): Promise<void>;
      takeOverAgent(): Promise<AgentControlState>;
      sendUserFeedback(payload: {
        author: string;
        promptId: number | null;
        vote: "up" | "down";
        note?: string;
        targetIds?: string[];
        connection?: { kind: string; id: string } | null;
        revision?: string;
      }): Promise<UserFeedbackEntry>;
      updateUserFeedbackNote(
        id: number,
        note: string,
      ): Promise<UserFeedbackEntry | null>;
      recordUserAction(action: Record<string, unknown>): Promise<void>;
      onControl(
        callback: (request: {
          method: string;
          params: any;
          sessionId?: string;
        }) => Promise<unknown>,
      ): () => void;
      onEvent(callback: (event: AppEvent) => void): () => void;
    };
  }
}

export type ConnectionKind = "joint" | "interface" | "fastening";
export interface ConnectionSelection {
  kind: ConnectionKind;
  id: string;
}
export interface ConnectionBase {
  id: string;
  name: string;
  description: string;
  component_ids: string[];
  resolution_error?: string;
}
export interface Joint extends ConnectionBase {
  moving_components?: string[];
  parent_components?: string[];
  child_components?: string[];
  kind: "rigid" | "revolute" | "slider";
  origin: Vector;
  axis: Vector;
  limits: [number, number] | null;
  position: number;
  interfaces: string[];
  fastenings: string[];
}
export interface Interface extends ConnectionBase {
  kind: "contact" | "clearance" | "press_fit" | "threaded" | "mesh";
  has_region: boolean;
  max_overlap_mm3: number;
  min_clearance_mm: number;
  max_gap_mm: number | null;
}
export interface FastenerSpec {
  kind: string;
  size: string;
  standard: string;
  length_mm: number | null;
  provider: string;
  simple: boolean;
  representation?: "catalogue" | "envelope";
  custom_factory?: boolean;
  manufacturer?: string;
  part_number?: string;
}
export interface Fastening extends ConnectionBase {
  kind: "through" | "tapped" | "insert";
  joint: string | null;
  sites: { name: string; origin: Vector; axis: Vector }[];
  hardware: { name: string; spec: FastenerSpec; offset_mm: number }[];
  hardware_ids: string[];
  quantity?: number;
  insertion_distance_mm: number;
  grip_mm: number | null;
  thread_depth_mm: number | null;
  min_engagement_mm: number | null;
  hole_depth_mm: number | null;
  min_tip_clearance_mm: number;
  access: { name: string; has_envelope: boolean; obstacles: string[] }[];
}
export type Connection = Joint | Interface | Fastening;
export interface HardwareBomItem {
  spec: FastenerSpec;
  quantity: number;
  [key: string]: unknown;
}
export interface Mechanics {
  motion?: import("./motion").MotionGraph;
  joints: Joint[];
  interfaces: Interface[];
  fastenings: Fastening[];
  hardware_bom: HardwareBomItem[];
}
export interface MechanicalFinding {
  id: string;
  concept: ConnectionKind | "assembly";
  entity: string;
  code: string;
  status: "pass" | "fail" | "unverified";
  severity: "info" | "warning" | "error";
  message: string;
  component_ids: string[];
  evidence: Record<string, unknown>;
}
export interface MechanicalReport {
  revision: string;
  schema_version: number;
  status: "pass" | "fail" | "incomplete";
  findings: MechanicalFinding[];
  coverage: Record<string, unknown>;
  scope?: { parts: string[]; component_ids: string[]; [key: string]: unknown };
  parts?: string[];
}
export interface HardwareView {
  mode: "all" | "hidden" | "selected";
  previewProgress: number;
}

export type PickMode = "object" | "face" | "edge";
export interface GeometrySelection {
  revision: string;
  entities: {
    ref: { id: string; kind: "face" | "edge"; index: number };
    type: string;
    outline: Vector[][];
    point?: Vector;
    center: Vector;
    normal?: Vector;
    radius_mm?: number;
    area_mm2?: number;
    length_mm?: number;
    source?: { file: string; line: number; symbol: string };
    feature_matches?: { name: string; site: number }[];
  }[];
  points?: [Vector, Vector];
  minimum_mm?: number;
  axis_distance_mm?: number;
  offset_along_normal_mm?: number;
}
export interface Rule {
  name: string;
  ids: string[];
  sites?: { name: string; site: number }[];
  tolerance?: number;
  metric: "pitch" | "min_gap" | "max_x" | "max_y" | "max_z" | "max_volume";
  limit: number;
  travel?: Vector;
  steps?: number;
}
export interface Reading {
  targets?: GeometrySelection["entities"][number]["ref"][];
  rule: Rule;
  status: "pass" | "fail" | "unverified";
  value?: number;
  reason?: string;
  kind?: string;
  overlap_mm3?: number;
  before?: { value?: number; status: string };
}
export interface Rebuild {
  status?: string;
  seconds?: number;
  build: string[];
  resume: string[];
  reuse: string[];
  moved: string[];
  definitions: Record<
    string,
    { action: string; reason: string; resume_at?: string }
  >;
}
export interface Proposal {
  rebuild?: Rebuild;
  id: string;
  name: string;
  revision: string;
  author: string;
  file?: string;
  changes: {
    name: string;
    before: string | number | boolean;
    after: string | number | boolean;
    line?: number;
  }[];
  results: Reading[];
  added: string[];
  modified: string[];
  removed: string[];
  volume_mm3: number;
  materials: Record<string, number>;
}
export interface Review {
  revision: string;
  results: Reading[];
  proposals: Proposal[];
  error: string | null;
}

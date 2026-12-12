import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import {
  Box,
  Boxes,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Layers3,
  Moon,
  RefreshCw,
  Search,
  Sun,
  X,
  Crosshair,
  Plug,
  Printer,
  MessageSquare,
  Plus,
  Link2,
  Nut,
  ShieldCheck,
  GitCompareArrows,
  AlertTriangle,
  Home,
  FolderOpen,
  Image,
  Settings2,
} from "lucide-react";
import "three-cad-viewer/css";
import "./style.css";
import { MotionPlayer } from "./motion";
import { GuidePanel } from "./GuidePanel";
import { guideHidden } from "./guides";
import type {
  Vector,
  PickMode,
  GeometrySelection,
  Review,
  Rule,
} from "./types";
import { compactSelection } from "./selection";
import { ReviewDialog } from "./ReviewDialog";
import "./review.css";
import { RenderPanel } from "./RenderPanel";
import { SlicerPanel } from "./SlicerPanel";
import { HomeScreen, ProjectOpener } from "./HomeScreen";
import { ConnectionsPanel, HardwareControls } from "./ConnectionsPanel";
import { ContextPanel } from "./ContextPanel";
import { MechanicalReview } from "./MechanicalReview";
import {
  connectionIds,
  emptyMechanics,
  findConnection,
  hardwareHidden,
  isHardware,
  previewOffsets,
  relatedConnections,
} from "./mechanics";
import { AnnotationCard } from "./AnnotationCard";
import { AnnotationEditor } from "./AnnotationEditor";
import { annotationNodes } from "./annotations";
import {
  AgentHeaderControls,
  AgentPresenceBar,
  livePresence,
} from "./AgentPresence";
import { defaultClipState, mergeClipCommand, sceneBounds } from "./clip";
import {
  diffScenes,
  formatComponentDiffTitle,
  serializeDiffForState,
} from "./diff";
import { initialVisibility, isIsolated, visibilityReducer } from "./visibility";
import type {
  AgentActivityEntry,
  AgentControlState,
  AgentState,
  FitProbe,
  ClipState,
  CompareMode,
  Component,
  DiffStatus,
  Measurement,
  Snapshot,
  Status,
  Theme,
  TreeNode,
  Annotation,
  SectionView,
  ViewportApi,
  ConnectionKind,
  ConnectionSelection,
  HardwareView,
  MechanicalFinding,
  MechanicalReport,
  LauncherState,
  ProjectChoice,
  ProjectSession,
} from "./types";

const Viewport = lazy(() =>
  import("./Viewport").then((module) => ({ default: module.Viewport })),
);

const title = (value: string) =>
  value
    .split("-")
    .map((word) =>
      word === "zp6" ? "ZP6" : word[0]?.toUpperCase() + word.slice(1),
    )
    .join(" ");
const leaves = (node: TreeNode): Component[] =>
  node.kind === "component" ? [node] : node.children.flatMap(leaves);
function storedTheme(): Theme {
  try {
    return localStorage.getItem("cadkit.theme") === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function App() {
  const [launcher, setLauncher] = useState<LauncherState | null>(null);
  const [error, setError] = useState("");
  const [opening, setOpening] = useState<{ choice?: ProjectChoice } | null>(
    null,
  );
  const [theme, setTheme] = useState<Theme>(storedTheme);
  useEffect(() => {
    let live = true;
    let receivedState = false;
    const off = window.cadkit.onEvent((event) => {
      if (event.type === "launcher") {
        receivedState = true;
        setLauncher(event.state);
        setError("");
      }
      if (event.type === "open-project") setOpening({ choice: event.choice });
    });
    window.cadkit
      .launcherState()
      .then((state) => {
        if (live && !receivedState) setLauncher(state);
      })
      .catch((failure) => {
        if (live) setError(String(failure));
      });
    return () => {
      live = false;
      off();
    };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("cadkit.theme", theme);
  }, [theme]);
  const onHome = () => {
    void window.cadkit
      .closeProject()
      .then(setLauncher)
      .catch((failure) => setError(String(failure)));
  };
  const onOpen = (choice?: ProjectChoice) => setOpening({ choice });
  return (
    <>
      {launcher?.active ? (
        <ProjectWorkbench
          key={launcher.active.sessionId}
          active={launcher.active}
          theme={theme}
          onTheme={setTheme}
          onHome={onHome}
          onOpen={onOpen}
        />
      ) : launcher ? (
        <>
          <HomeScreen state={launcher} onState={setLauncher} onOpen={onOpen} />
          <button
            className="icon-button home-theme-toggle"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
          >
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </>
      ) : (
        <div className="launcher-loading" role="status">
          Opening CadKit…
        </div>
      )}
      {error && (
        <div className="launcher-error" role="alert">
          <span>{error}</span>
          <button aria-label="Dismiss error" onClick={() => setError("")}>
            <X size={16} />
          </button>
        </div>
      )}
      {opening && (
        <ProjectOpener
          choice={opening.choice}
          onState={setLauncher}
          onClose={() => setOpening(null)}
        />
      )}
    </>
  );
}

function ProjectWorkbench({
  active,
  theme,
  onTheme,
  onHome,
  onOpen,
}: {
  active: ProjectSession;
  theme: Theme;
  onTheme: (theme: Theme) => void;
  onHome: () => void;
  onOpen: (choice?: ProjectChoice) => void;
}) {
  const [scene, setScene] = useState<Snapshot | null>(null);
  const [variantSelection, setVariantSelection] = useState<
    Record<string, string>
  >({});
  const variantRequest = useRef(0);
  const [status, setStatus] = useState<Status>({
    phase: "building",
    message: "Starting CadQuery…",
  });
  const [tab, setTab] = useState<
    "assembly" | "parts" | "connections" | "guides"
  >("assembly");
  const [guideId, setGuideId] = useState("");
  const [guideStepIndex, setGuideStepIndex] = useState(-1);
  const [guideReplay, setGuideReplay] = useState(0);
  const activeGuide =
    tab === "guides"
      ? (scene?.guides?.find((g) => g.id === guideId) ?? scene?.guides?.[0])
      : undefined;
  const guideStep = activeGuide?.steps[guideStepIndex] ?? null;
  const guidePresentation = useMemo(
    () =>
      activeGuide
        ? { guide: activeGuide, step: guideStep, replay: guideReplay }
        : null,
    [activeGuide, guideStep, guideReplay],
  );
  useEffect(() => {
    setGuideStepIndex(-1);
  }, [scene?.revision]);
  const [search, setSearch] = useState("");
  const [visibility, dispatchVisibility] = useReducer(
    visibilityReducer,
    initialVisibility,
  );
  const { hidden: manualHidden, isolation } = visibility;
  const [selectedConnection, setSelectedConnection] =
    useState<ConnectionSelection | null>(null);
  const [hardwareView, setHardwareView] = useState<HardwareView>({
    mode: "all",
    previewProgress: 0,
  });
  const [mechanicalReport, setMechanicalReport] =
    useState<MechanicalReport | null>(null);
  const [validating, setValidating] = useState(false);
  const [validationError, setValidationError] = useState("");
  const [exportReview, setExportReview] = useState<{
    part: string;
    report: MechanicalReport;
  } | null>(null);
  const mechanics = scene?.mechanics ?? emptyMechanics;
  const connection = findConnection(mechanics, selectedConnection);
  const [inspectorOpen, setInspectorOpen] = useState(
    () => localStorage.getItem("cadkit.inspector") !== "closed",
  );
  const [contextPinned, setContextPinned] = useState(
    () => localStorage.getItem("cadkit.context.pinned") !== "false",
  );
  const [contextView, setContextView] = useState<"selection" | "checks">(
    "selection",
  );
  const [motionOpen, setMotionOpen] = useState(false);
  const [measureOpen, setMeasureOpen] = useState(false);
  const [hoverHighlightIds, setHoverHighlightIds] = useState<string[]>([]);
  const [backTarget, setBackTarget] = useState<{
    selected: string[];
    partName: string | null;
  } | null>(null);
  const toggleInspector = () => {
    setInspectorOpen((open) => {
      localStorage.setItem("cadkit.inspector", open ? "closed" : "open");
      return !open;
    });
  };
  const toggleContextPin = () => {
    setContextPinned((pinned) => {
      const next = !pinned;
      localStorage.setItem("cadkit.context.pinned", next ? "true" : "false");
      if (next) {
        setInspectorOpen(true);
        localStorage.setItem("cadkit.inspector", "open");
      }
      return next;
    });
  };
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string[]>([]);
  const selectedHardwareIds =
    connection && "hardware_ids" in connection
      ? connection.hardware_ids
      : selected;
  const hidden = useMemo(
    () =>
      activeGuide
        ? guideHidden(scene?.components ?? [], activeGuide, guideStep)
        : hardwareHidden(
            scene?.components ?? [],
            manualHidden,
            hardwareView,
            selectedHardwareIds,
          ),
    [
      scene,
      manualHidden,
      hardwareView,
      selectedHardwareIds,
      activeGuide,
      guideStep,
    ],
  );
  const offsets = useMemo(
    () =>
      activeGuide
        ? new Map<string, Vector>()
        : previewOffsets(
            scene?.components ?? [],
            hardwareView,
            selectedHardwareIds,
          ),
    [scene, hardwareView, selectedHardwareIds, activeGuide],
  );
  const motionPlayer = useMemo(
    () =>
      scene?.mechanics?.motion?.joints.length
        ? new MotionPlayer(scene.mechanics.motion)
        : null,
    [scene?.revision],
  );
  const [motionActive, setMotionActive] = useState(false);
  useEffect(() => {
    setMotionActive(false);
    if (!motionPlayer) return;
    const off = motionPlayer.subscribe(() =>
      setMotionActive(motionPlayer.getSnapshot().active),
    );
    return () => {
      off();
      motionPlayer.dispose();
    };
  }, [motionPlayer]);
  useEffect(() => {
    if (activeGuide) motionPlayer?.reset();
  }, [activeGuide, motionPlayer]);
  const previewActive = offsets.size > 0 || motionActive || !!activeGuide;
  const [partName, setPartName] = useState<string | null>(null);
  const [pickMode, setPickMode] = useState<PickMode>("object");
  const [geometry, setGeometry] = useState<GeometrySelection | null>(null);
  const sequence = useRef(0);
  const clearGeometry = () => {
    sequence.current++;
    setGeometry(null);
  };
  const [review, setReview] = useState<Review | null>(null);
  const [reviewView, setReviewView] = useState<{
    id?: string;
    against?: string;
  } | null>(null);
  const [fitProbe, setFitProbe] = useState<FitProbe | null>(null);
  const [measurement, setMeasurement] = useState<Measurement | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [measureError, setMeasureError] = useState("");
  const [notice, setNotice] = useState("");
  const [exporting, setExporting] = useState(false);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [sectionView, setSectionView] = useState<SectionView | null>(null);
  const [clip, setClip] = useState<ClipState>(() =>
    defaultClipState(sceneBounds([]), "cutaway", false),
  );
  const clipInitialized = useRef(false);
  const [editingAnnotation, setEditingAnnotation] = useState<Annotation | null>(
    null,
  );
  const [noteRows, setNoteRows] = useState<Set<string>>(new Set());
  const nodes = useMemo(
    () => (scene ? annotationNodes(scene.tree) : new Map<string, TreeNode>()),
    [scene],
  );
  const [highlights, setHighlights] = useState({
    ids: [] as string[],
    color: "#f1c789",
  });
  const [renderOpen, setRenderOpen] = useState(false);
  const [printParts, setPrintParts] = useState<string[] | null>(null);
  const [agentSeen, setAgentSeen] = useState(false);
  const [agentControl, setAgentControl] = useState<AgentControlState>({
    follow: true,
    followAuthor: null,
    blockedUntil: 0,
  });
  const [agents, setAgents] = useState<AgentState[]>([]);
  const presence = useMemo(() => livePresence(agents), [agents]);
  const agentCursors = useMemo(
    () =>
      presence.flatMap(({ agent, anchor, author, label, active, step }) =>
        anchor
          ? [
              {
                anchor,
                colorIndex: agent.colorIndex,
                author,
                label: step ? `${label} (${step})` : label,
                active,
              },
            ]
          : [],
      ),
    [presence],
  );
  const [recentVote, setRecentVote] = useState<{
    author: string;
    vote: "up" | "down";
  } | null>(null);
  const [pendingNotes, setPendingNotes] = useState<
    { id: number; author: string }[]
  >([]);
  const pendingNote = pendingNotes[0];
  const [agentHistory, setAgentHistory] = useState<AgentActivityEntry[]>([]);
  const [activityOpen, setActivityOpen] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const voteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewportApi = useRef<ViewportApi | null>(null);
  const forcedMeasurement = useRef<Measurement | null>(null);
  const controlHandler = useRef<
    (request: { method: string; params: any }) => Promise<unknown>
  >(async () => {
    throw new Error("View is loading");
  });
  const currentRevision = useRef("");
  const sceneRef = useRef<Snapshot | null>(null);
  const [baselineScene, setBaselineScene] = useState<Snapshot | null>(null);
  const [baselinePinned, setBaselinePinned] = useState(false);
  const baselinePinnedRef = useRef(false);
  baselinePinnedRef.current = baselinePinned;
  const baselineSceneRef = useRef<Snapshot | null>(null);
  baselineSceneRef.current = baselineScene;
  const [compareMode, setCompareMode] = useState<CompareMode>("off");
  const compareModeRef = useRef<CompareMode>("off");
  compareModeRef.current = compareMode;
  const [changedOnly, setChangedOnly] = useState(false);
  const [diffDismissed, setDiffDismissed] = useState(false);
  const [diffPulse, setDiffPulse] = useState<{
    revision: string;
    added: string[];
    modified: string[];
  } | null>(null);
  const rawDiff = useMemo(
    () => (baselineScene && scene ? diffScenes(baselineScene, scene) : null),
    [baselineScene, scene],
  );
  const sceneDiff = diffDismissed ? null : rawDiff;
  const ghostTargets = useMemo(() => {
    const map = new Map<string, DiffStatus>();
    if (!rawDiff) return map;
    for (const item of rawDiff.modified) map.set(item.id, "modified");
    for (const item of rawDiff.removed) map.set(item.id, "removed");
    return map;
  }, [rawDiff]);
  const shapeCache = useRef(new Map<string, Snapshot["shapes"]>());
  const shapeGeneration = useRef<number | undefined>(undefined);
  const measureSequence = useRef(0);

  const acceptScene = (next: Snapshot) => {
    if (shapeGeneration.current !== next.source_generation) {
      shapeCache.current.clear();
      shapeGeneration.current = next.source_generation;
    }
    const geometry = next.geometry_revision ?? next.revision;
    const shapes = next.shapes ?? shapeCache.current.get(geometry);
    if (!shapes) {
      void window.cadkit.load().then((loaded) => {
        if (loaded.scene) acceptScene(loaded.scene);
      });
      return;
    }
    shapeCache.current.delete(geometry);
    shapeCache.current.set(geometry, shapes);
    while (shapeCache.current.size > 3)
      shapeCache.current.delete(shapeCache.current.keys().next().value!);
    next = { ...next, shapes };
    if (currentRevision.current === next.revision) return;
    const prevScene = sceneRef.current;
    currentRevision.current = next.revision;
    sceneRef.current = next;
    setScene(next);
    clearGeometry();
    setReview(next.review ?? null);
    setReviewView(null);
    setFitProbe(null);
    if (prevScene) {
      const effectiveBaseline =
        baselinePinnedRef.current && baselineSceneRef.current
          ? baselineSceneRef.current
          : prevScene;
      if (!baselinePinnedRef.current || !baselineSceneRef.current) {
        setBaselineScene(prevScene);
      }
      setDiffDismissed(false);
      if (compareModeRef.current === "before") setCompareMode("off");
      const nextDiff = diffScenes(effectiveBaseline, next);
      if (nextDiff.changedIds.length > 0) {
        setDiffPulse({
          revision: next.revision,
          added: nextDiff.added.map((c) => c.id),
          modified: nextDiff.modified.map((m) => m.id),
        });
      } else {
        setDiffPulse(null);
      }
      if (nextDiff.totalChanged === 0) {
        setChangedOnly(false);
      }
      if (
        nextDiff.totalChanged > 0 ||
        Object.keys(nextDiff.connections).length > 0 ||
        nextDiff.parameters.length > 0
      ) {
        setAgentHistory((before) => [
          ...before.slice(-49),
          {
            id: -Date.now(),
            phase: "done",
            author: "build",
            method: "rebuild",
            label: "Rebuilt",
            detail: nextDiff.summary,
            targetIds: nextDiff.changedIds,
            point: null,
            time: Date.now(),
          },
        ]);
      }
    }
    if (!clipInitialized.current) {
      clipInitialized.current = true;
      setClip(defaultClipState(sceneBounds(next.components), "cutaway", false));
    }
    setVariantSelection(next.project.variant_selection ?? {});
    setHardwareView((before) => ({ ...before, previewProgress: 0 }));
    setSelectedConnection((before) =>
      findConnection(next.mechanics ?? emptyMechanics, before) ? before : null,
    );
    setMechanicalReport(null);
    setValidationError("");
    setExportReview(null);
    const ids = new Set(next.components.map((c) => c.id));
    dispatchVisibility({ type: "reconcile", ids: [...ids] });
    setSelected((before) => before.filter((id) => ids.has(id)));
    setMeasurement(null);
    const nextNodes = annotationNodes(next.tree);
    setSectionView(null);
    const canFollow = (a: Annotation) =>
      Boolean(a.target && nextNodes.has(a.target) && !a.point && !a.from);
    setAnnotations((before) => before.filter(canFollow));
    setEditingAnnotation((before) =>
      before && canFollow(before) ? before : null,
    );
    setNoteRows(
      (before) => new Set([...before].filter((id) => nextNodes.has(id))),
    );
    setHighlights({ ids: [], color: "#f1c789" });
    forcedMeasurement.current = null;
  };
  useEffect(() => {
    let live = true;
    const off = window.cadkit.onEvent((event) => {
      if (
        "sessionId" in event &&
        event.sessionId &&
        event.sessionId !== active.sessionId
      )
        return;
      if (event.type === "scene") acceptScene(event.scene);
      if (
        event.type === "review" &&
        currentRevision.current === event.review.revision
      )
        setReview(event.review);
      if (event.type === "status") setStatus(event);
      if (event.type === "agents") {
        if (event.agents.length) setAgentSeen(true);
        setAgents(event.agents);
      }
      if (event.type === "agent-control") {
        setAgentControl(event);
        if (!event.follow && event.blockedUntil > Date.now())
          setPendingNotes([]);
      }
      if (event.type === "user-feedback") {
        const fb = event.entry;
        const entry: AgentActivityEntry = {
          id: 1_000_000 + fb.id,
          phase: "done",
          author: `you → ${fb.author}`,
          method: "user_feedback",
          label: fb.vote === "up" ? "👍 Approved" : "👎 Flagged",
          detail: fb.note || fb.promptText || "",
          targetIds: fb.targetIds,
          point: null,
          time: fb.time,
        };
        setAgentHistory((before) => {
          const idx = before.findIndex((item) => item.id === entry.id);
          if (idx >= 0) {
            const next = [...before];
            next[idx] = entry;
            return next;
          }
          return [...before.slice(-49), entry];
        });
      }
      if (event.type === "agent-activity") {
        setAgentSeen(true);
        const entry: AgentActivityEntry = {
          id: event.id,
          phase: event.phase,
          author: event.author,
          method: event.method,
          label: event.label,
          detail: event.detail,
          targetIds: event.targetIds,
          point: event.point,
          time: event.time,
        };
        setAgentHistory((before) => {
          const idx = before.findIndex((item) => item.id === entry.id);
          if (idx >= 0) {
            const next = [...before];
            next[idx] = entry;
            return next;
          }
          return [...before.slice(-49), entry];
        });
      }
    });
    window.cadkit
      .load()
      .then((result) => {
        if (!live || result.launcher.active?.sessionId !== active.sessionId)
          return;
        if (result.scene) acceptScene(result.scene);
        setStatus(result.status);
        if (result.agents?.length) {
          setAgents(result.agents);
          setAgentSeen(true);
        }
        if (result.agentControl) {
          setAgentControl(result.agentControl);
          if (!result.agentControl.follow) setAgentSeen(true);
        }
      })
      .catch((error) => {
        if (live) setStatus({ phase: "error", message: error.message });
      });
    return () => {
      live = false;
      if (voteTimer.current) clearTimeout(voteTimer.current);
      off();
    };
  }, []);
  useEffect(
    () =>
      window.cadkit.onControl((request) => {
        if (request.sessionId && request.sessionId !== active.sessionId)
          throw new Error("Project session changed. Read get_state again.");
        return controlHandler.current(request);
      }),
    [],
  );

  useEffect(() => {
    const sequence = ++measureSequence.current;
    setMeasurement(null);
    setMeasureError("");
    if (
      !scene ||
      selected.length !== 2 ||
      selectedConnection ||
      previewActive
    ) {
      setMeasuring(false);
      return;
    }
    if (
      forcedMeasurement.current?.revision === scene.revision &&
      forcedMeasurement.current.ids.join() === selected.join()
    ) {
      setMeasurement(forcedMeasurement.current);
      forcedMeasurement.current = null;
      setMeasuring(false);
      return;
    }
    setMeasuring(true);
    window.cadkit
      .measure({ revision: scene.revision, ids: selected })
      .then((result) => {
        if (
          sequence === measureSequence.current &&
          result.revision === currentRevision.current
        )
          setMeasurement(result);
      })
      .catch((error) => {
        if (sequence === measureSequence.current)
          setMeasureError(error.message);
      })
      .finally(() => {
        if (sequence === measureSequence.current) setMeasuring(false);
      });
  }, [selected, scene?.revision, selectedConnection, previewActive]);

  const resetHardwarePreview = () =>
    setHardwareView((before) => ({ ...before, previewProgress: 0 }));
  const resetPreview = () => {
    if (activeGuide) setTab("assembly");
    resetHardwarePreview();
    motionPlayer?.reset();
  };
  const canPick = !previewActive && compareMode === "off" && !sectionView;
  const pickGeometry = async (id: string, near: Vector, multiple: boolean) => {
    if (!scene || !canPick || pickMode === "object") return;
    const request = ++sequence.current;
    const targets: object[] = [];
    if (multiple && geometry) {
      const first = geometry.entities.at(-1)!;
      targets.push(
        first.point
          ? { id: first.ref.id, kind: first.ref.kind, near: first.point }
          : first.ref,
      );
    }
    targets.push({ id, kind: pickMode, near });
    try {
      const selection: GeometrySelection = await window.cadkit.design(
        "select_geometry",
        { revision: scene.revision, targets },
      );
      if (
        request !== sequence.current ||
        selection.revision !== currentRevision.current
      )
        return;
      setGeometry(selection);
      setFitProbe(null);
      void window.cadkit.recordUserAction({
        type: "geometry_selection",
        selection: compactSelection(selection),
      });
    } catch (error) {
      if (request === sequence.current) setNotice(String(error));
    }
  };
  const saveRule = async (rule: Rule) => {
    await window.cadkit.design("save_requirement", {
      revision: scene?.revision,
      rule,
    });
    setNotice("Requirement saved");
  };
  const pick = (id: string, multiple = false) => {
    clearGeometry();
    setSelectedConnection(null);
    setContextView("selection");
    setBackTarget(null);
    setHoverHighlightIds([]);
    resetHardwarePreview();
    setPartName(null);
    setSelected((before) => {
      const next = multiple
        ? before.includes(id)
          ? before.filter((item) => item !== id)
          : [...before.slice(-1), id]
        : [id];
      void window.cadkit
        .recordUserAction({ type: "select", ids: next })
        .catch(() => {});
      return next;
    });
  };
  const chosen = scene?.components.find(
    (c) => c.id === selected[selected.length - 1],
  );
  const part = scene?.project.parts.find(
    (p) => p.name === (partName ?? chosen?.part),
  );
  const toggleVisibility = (node: TreeNode) => {
    dispatchVisibility({ type: "toggle", ids: leaves(node).map((c) => c.id) });
  };
  const isolate = (ids: string[]) => {
    dispatchVisibility({ type: "isolate", ids });
  };
  const rebuild = () => {
    void window.cadkit
      .rebuild()
      .catch((error) => setStatus({ phase: "error", message: error.message }));
  };
  const projectSettings = () =>
    onOpen({
      directory: active.projectDir,
      entries: [
        {
          projectDir: active.projectDir,
          reference: active.reference,
          python: active.python,
          label: scene?.project.name ?? "Current project",
        },
      ],
    });
  const savePreview = (revision: string, manual = false) => {
    if (revision !== currentRevision.current || status.phase !== "ready")
      return;
    if (
      !manual &&
      (selected.length ||
        hidden.size ||
        highlights.ids.length ||
        annotations.length ||
        geometry ||
        reviewView ||
        fitProbe ||
        previewActive ||
        compareMode !== "off")
    )
      return;
    void window.cadkit
      .saveProjectPreview({ revision, manual })
      .then(() => {
        if (manual) setNotice("Project preview saved");
      })
      .catch((failure) => {
        if (manual) setNotice(String(failure));
      });
  };
  const toggleCollapsed = (id: string) =>
    setCollapsed((before) => {
      const next = new Set(before);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  const runValidation = async (parts?: string[]) => {
    if (!scene) throw new Error("Build a project first");
    motionPlayer?.reset();
    setValidating(true);
    setValidationError("");
    try {
      const result = await window.cadkit.mechanicalReport({
        revision: scene.revision,
        ...(parts ? { parts } : {}),
      });
      if (result.revision !== currentRevision.current)
        throw new Error("Build changed; run checks again");
      if (!parts) setMechanicalReport(result);
      return result;
    } catch (error) {
      setValidationError(String(error));
      throw error;
    } finally {
      setValidating(false);
    }
  };
  const doExport = async (name: string, validationOverride?: string) => {
    setExporting(true);
    try {
      if (await window.cadkit.exportPart(name, validationOverride))
        setNotice(`Exported ${title(name)}`);
    } catch (error) {
      setNotice(String(error));
    } finally {
      setExporting(false);
    }
  };
  const exportPart = async () => {
    if (!part) return;
    setExporting(true);
    try {
      const report = await runValidation([part.name]);
      if (
        report.findings.some(
          (f) =>
            f.status === "fail" ||
            (f.status === "unverified" &&
              !(f.concept === "assembly" && f.entity === "coverage")),
        )
      )
        setExportReview({ part: part.name, report });
      else await doExport(part.name);
    } catch (error) {
      setNotice(String(error));
    } finally {
      setExporting(false);
    }
  };
  const selectConnection = (
    kind: ConnectionKind,
    id: string,
    focus = true,
    fromContext = false,
  ) => {
    const candidate = findConnection(mechanics, { kind, id });
    if (!candidate) throw new Error(`Unknown ${kind}: ${id}`);
    if (
      fromContext &&
      !selectedConnection &&
      (selected.length > 0 || partName)
    ) {
      setBackTarget({ selected, partName });
    } else if (!fromContext) {
      setBackTarget(null);
    }
    setContextView("selection");
    setHoverHighlightIds([]);
    setSelectedConnection({ kind, id });
    setPartName(null);
    setSelected(candidate.component_ids);
    if (!fromContext) setTab("connections");
    setMeasurement(null);
    setHardwareView((before) => ({
      mode: focus && kind === "fastening" ? "selected" : before.mode,
      previewProgress: 0,
    }));
    if (focus) {
      dispatchVisibility({ type: "show", ids: connectionIds(candidate) });
      setHighlights({ ids: connectionIds(candidate), color: "#f1c789" });
    }
  };
  const showFinding = (finding: MechanicalFinding) => {
    resetPreview();
    setContextView("selection");
    setHoverHighlightIds([]);
    setHighlights({
      ids: finding.component_ids,
      color: finding.status === "fail" ? "#ec9b85" : "#f1c789",
    });
    dispatchVisibility({ type: "show", ids: finding.component_ids });
    if (
      finding.concept !== "assembly" &&
      findConnection(mechanics, { kind: finding.concept, id: finding.entity })
    )
      selectConnection(finding.concept, finding.entity, false);
    else {
      setSelectedConnection(null);
      setPartName(null);
    }
    setSelected(finding.component_ids);
    if (
      scene?.components.some(
        (component) =>
          finding.component_ids.includes(component.id) && isHardware(component),
      )
    ) {
      setHardwareView((before) => ({
        ...before,
        mode: "selected",
        previewProgress: 0,
      }));
    }
  };

  const uiState = () => ({
    geometrySelection: canPick ? compactSelection(geometry) : null,
    reviewView,
    revision: scene?.revision,
    theme,
    selected,
    selectedPart: part ?? null,
    selectedComponents:
      scene?.components.filter((c) => selected.includes(c.id)) ?? [],
    hidden: [...hidden],
    manualHidden: [...manualHidden],
    selectedConnection,
    selectedConnectionDetails: connection ?? null,
    hardwareView,
    guide: activeGuide
      ? {
          id: activeGuide.id,
          step: guideStep?.id ?? null,
          index: guideStepIndex,
        }
      : null,
    presentation: {
      pose: activeGuide
        ? "assembly-guide"
        : motionActive
          ? "motion-preview"
          : previewActive
            ? "hardware-preview"
            : "installed",
      jointPositions: motionPlayer?.getSnapshot().values ?? {},
      measurementFrame: "installed",
      offsetIds: [...offsets.keys()],
    },
    mechanicalReport,
    isolation: isolation
      ? {
          ids: [...isolation.ids],
          previousHidden: [...isolation.previousHidden],
        }
      : null,
    highlights,
    annotations,
    sectionView: sectionView
      ? {
          ...sectionView,
          components: sectionView.components.map(({ lines, ...c }) => ({
            ...c,
            curves: lines.length,
          })),
        }
      : null,
    fitProbe: fitProbe && {
      author: fitProbe.author,
      track: fitProbe.track,
      baselineRevision: fitProbe.baselineRevision,
      ids: fitProbe.ids,
      index: fitProbe.index,
      sample: fitProbe.samples[fitProbe.index],
    },
    measurement,
    measuring,
    measureError,
    camera: viewportApi.current?.camera() ?? null,
    clip,
    compare: {
      available: Boolean(baselineScene),
      mode: compareMode,
      pinned: baselinePinned,
      baselineRevision: baselineScene?.revision ?? null,
      changedOnly,
    },
    diff: serializeDiffForState(rawDiff),
    viewport: viewportApi.current?.rectangle() ?? null,
  });
  const setFollow = (enabled: boolean, author?: string | null) => {
    void window.cadkit
      .setAgentFollow(enabled, author)
      .catch((error) => setNotice(error.message));
  };
  const takeOver = () => {
    setPendingNotes([]);
    void window.cadkit
      .takeOverAgent()
      .catch((error) => setNotice(error.message));
  };
  const submitVote = (agent: AgentState, vote: "up" | "down") => {
    void window.cadkit
      .sendUserFeedback({
        author: agent.author,
        promptId: agent.prompt?.id ?? null,
        vote,
        targetIds: selected,
        connection: selectedConnection,
        revision: scene?.revision,
      })
      .then((entry) => {
        setRecentVote({ author: entry.author, vote });
        if (voteTimer.current) clearTimeout(voteTimer.current);
        voteTimer.current = setTimeout(() => setRecentVote(null), 2000);
        if (vote === "down")
          setPendingNotes((notes) => [
            ...notes,
            { id: entry.id, author: entry.author },
          ]);
      })
      .catch((error) => setNotice(error.message));
  };
  const dismissFeedbackNote = (id: number) =>
    setPendingNotes((notes) => notes.filter((note) => note.id !== id));
  const submitFeedbackNote = async (id: number, note: string) => {
    try {
      if (
        note.trim() &&
        !(await window.cadkit.updateUserFeedbackNote(id, note))
      ) {
        setNotice("Feedback expired");
        return;
      }
      dismissFeedbackNote(id);
    } catch (error) {
      setNotice(String(error));
    }
  };
  const focusActivityEntry = (entry: AgentActivityEntry) => {
    if (!scene || !entry.targetIds.length) return;
    const valid = entry.targetIds.filter((id) =>
      scene.components.some((c) => c.id === id),
    );
    if (!valid.length) return;
    dispatchVisibility({ type: "show", ids: valid });
    setHighlights({ ids: valid, color: "#9c82f8" });
    viewportApi.current?.focus(valid);
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || (reviewView && event.key !== "Escape"))
        return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      )
        return;
      if (editingAnnotation || renderOpen || printParts || exportReview) return;
      if (event.key === "Escape") {
        if (reviewView) {
          event.preventDefault();
          setReviewView(null);
          return;
        }
        if (geometry) {
          clearGeometry();
          return;
        }
        if (activityOpen) {
          setActivityOpen(false);
          return;
        }
        if (presence.length) {
          takeOver();
          return;
        }
        if (measureOpen) {
          setMeasureOpen(false);
          return;
        }
        if (contextView === "checks") {
          setContextView("selection");
          return;
        }
        if (
          !contextPinned &&
          (selected.length > 0 || partName || selectedConnection)
        ) {
          setSelected([]);
          setPartName(null);
          setSelectedConnection(null);
          setBackTarget(null);
        }
        return;
      }
      if (
        (event.key === "m" || event.key === "M") &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        scene
      ) {
        event.preventDefault();
        setMeasureOpen((open) => !open);
        return;
      }
      if (
        (event.key === "b" || event.key === "B") &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        baselineScene &&
        !activeGuide
      ) {
        event.preventDefault();
        setCompareMode((mode) => (mode === "before" ? "off" : "before"));
        return;
      }
      if (
        (event.key === "g" || event.key === "G") &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        baselineScene &&
        !activeGuide
      ) {
        event.preventDefault();
        setCompareMode((mode) => (mode === "ghost" ? "off" : "ghost"));
        return;
      }
      if (
        (event.key === "f" || event.key === "F") &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        scene
      ) {
        event.preventDefault();
        const visibleSelected = selected.filter((id) => !hidden.has(id));
        if (!event.shiftKey && visibleSelected.length > 0) {
          viewportApi.current?.focus(visibleSelected);
        } else {
          viewportApi.current?.camera({ fit: true });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activityOpen,
    geometry,
    reviewView,
    presence.length,
    editingAnnotation,
    renderOpen,
    printParts,
    exportReview,
    scene,
    selected,
    hidden,
    measureOpen,
    contextView,
    contextPinned,
    partName,
    selectedConnection,
    baselineScene,
    activeGuide,
  ]);

  const waitForFrame = () =>
    new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(fallback);
        resolve();
      };
      const fallback = setTimeout(finish, 80);
      requestAnimationFrame(() => requestAnimationFrame(finish));
    });

  controlHandler.current = async ({ method, params }) => {
    if (method === "set_capture_mode") {
      flushSync(() => setCapturing(Boolean(params?.capturing)));
      await waitForFrame();
      return { capturing: Boolean(params?.capturing) };
    }
    if (method === "get_state") return uiState();
    if (!scene) throw new Error("Build a project first");
    if (params.revision && params.revision !== scene.revision)
      throw new Error("Stale view revision; read get_state again");
    const nodes = new Map<string, TreeNode>();
    const visit = (node: TreeNode) => {
      nodes.set(node.id, node);
      if (node.kind === "assembly") node.children.forEach(visit);
    };
    visit(scene.tree);
    const expand = (ids: string[], componentsOnly = false) => [
      ...new Set(
        ids.flatMap((id) => {
          const node = nodes.get(id);
          if (!node || (componentsOnly && node.kind !== "component"))
            throw new Error(
              `Unknown component${componentsOnly ? "" : " or assembly"}: ${id}`,
            );
          return leaves(node).map((c) => c.id);
        }),
      ),
    ];
    if (method === "show_guide") {
      const guide = scene.guides?.find((g) => g.id === params.guide);
      if (!guide) throw new Error("Unknown assembly guide");
      const index =
        params.step == null
          ? -1
          : guide.steps.findIndex((s) => s.id === params.step);
      if (params.step != null && index < 0)
        throw new Error("Unknown assembly step");
      setGuideId(guide.id);
      setGuideStepIndex(index);
      setGuideReplay((n) => n + 1);
      setTab("guides");
      return {
        revision: scene.revision,
        guide: guide.id,
        step: guide.steps[index] ?? null,
      };
    }
    if (method === "close_guide") {
      setTab("assembly");
      return { closed: true };
    }
    if (method === "inspect") {
      if (
        params.part &&
        !scene.project.parts.some((p) => p.name === params.part)
      )
        throw new Error(`Unknown Part: ${params.part}`);
      const ids = params.ids
        ? expand(params.ids)
        : params.part
          ? scene.components
              .filter((c) => c.part === params.part)
              .map((c) => c.id)
          : selected;
      const components = scene.components.filter((c) => ids.includes(c.id));
      const partNames = new Set([
        ...components.map((c) => c.part),
        params.part ?? part?.name,
      ]);
      return {
        revision: scene.revision,
        components,
        parts: scene.project.parts.filter((p) => partNames.has(p.name)),
        measurement,
        connections: relatedConnections(mechanics, ids),
        measurementFrame: "installed",
        annotations: annotations.filter(
          (a) => a.target && [...ids, ...(params.ids ?? [])].includes(a.target),
        ),
      };
    }
    if (method === "inspect_connection") {
      const target =
        params.kind && params.id
          ? { kind: params.kind, id: params.id }
          : selectedConnection;
      const candidate = findConnection(mechanics, target);
      if (!candidate) throw new Error("Select a Joint, Interface or Fastening");
      return {
        revision: scene.revision,
        kind: target!.kind,
        connection: candidate,
        findings:
          mechanicalReport?.findings.filter(
            (f) => f.concept === target!.kind && f.entity === candidate.name,
          ) ?? [],
        validation: mechanicalReport ? "checked" : "not_checked",
      };
    }
    if (method === "show_mechanical_report") {
      flushSync(() => {
        setMechanicalReport(params);
        setValidationError("");
      });
    } else if (method === "select_connection") {
      flushSync(() =>
        selectConnection(params.kind, params.id, params.focus !== false),
      );
    } else if (method === "set_hardware_view") {
      if (params.mode && !["all", "hidden", "selected"].includes(params.mode))
        throw new Error("Invalid hardware visibility mode");
      if (
        params.previewProgress !== undefined &&
        (!Number.isFinite(params.previewProgress) ||
          params.previewProgress < 0 ||
          params.previewProgress > 1)
      )
        throw new Error("previewProgress must be between 0 and 1");
      flushSync(() => {
        setHardwareView((before) => ({
          mode: params.mode ?? before.mode,
          previewProgress:
            (params.mode ?? before.mode) === "hidden"
              ? 0
              : (params.previewProgress ?? before.previewProgress),
        }));
        if (params.previewProgress) {
          setMeasurement(null);
          forcedMeasurement.current = null;
        }
      });
    } else if (method === "select") {
      if (
        params.part &&
        !scene.project.parts.some((p) => p.name === params.part)
      )
        throw new Error(`Unknown Part: ${params.part}`);
      const ids = params.part
        ? scene.components
            .filter((c) => c.part === params.part)
            .slice(0, 1)
            .map((c) => c.id)
        : expand(params.ids ?? [], true);
      flushSync(() => {
        setSelected(ids);
        setSelectedConnection(null);
        resetPreview();
        setPartName(params.part ?? null);
      });
    } else if (method === "visibility") {
      if (!params.ids.length && params.action !== "show")
        throw new Error("Choose IDs to hide or isolate");
      const ids = params.ids.length
        ? expand(params.ids)
        : scene.components.map((c) => c.id);
      flushSync(() => {
        if (params.action === "isolate") isolate(ids);
        else if (params.action === "show" && !params.ids.length) {
          dispatchVisibility({ type: "showAll" });
          setHardwareView((before) => ({ ...before, mode: "all" }));
        } else dispatchVisibility({ type: params.action, ids });
      });
    } else if (method === "highlight") {
      const ids = expand(params.ids);
      flushSync(() => setHighlights({ ids, color: params.color }));
    } else if (method === "camera") {
      if (!viewportApi.current) throw new Error("Viewport is loading");
      viewportApi.current.camera(params);
    } else if (method === "clip") {
      const nextClip = mergeClipCommand(
        clip,
        params,
        sceneBounds(scene.components),
      );
      flushSync(() => setClip(nextClip));
      await waitForFrame();
      return { ...uiState(), clip: nextClip };
    } else if (method === "compare") {
      const nextMode: CompareMode = params.mode ?? compareMode;
      const nextPinned =
        params.pin !== undefined ? Boolean(params.pin) : baselinePinned;
      const nextChangedOnly =
        params.changedOnly !== undefined
          ? Boolean(params.changedOnly)
          : changedOnly;
      if (nextMode !== "off" && !baselineScene) {
        throw new Error("No previous build to compare yet");
      }
      flushSync(() => {
        if (params.mode !== undefined) setCompareMode(nextMode);
        if (params.pin !== undefined) setBaselinePinned(nextPinned);
        if (params.changedOnly !== undefined) {
          if (nextChangedOnly) setDiffDismissed(false);
          setChangedOnly(nextChangedOnly);
        }
      });
      await waitForFrame();
      return {
        ...uiState(),
        compare: {
          available: Boolean(baselineScene),
          mode: nextMode,
          pinned: nextPinned,
          baselineRevision: baselineScene?.revision ?? null,
          changedOnly: nextChangedOnly,
        },
        diff: serializeDiffForState(rawDiff),
      };
    } else if (method === "show_proposals") {
      flushSync(() =>
        setReviewView({ id: params.id, against: params.against }),
      );
    } else if (method === "show_geometry") {
      if (!canPick) throw new Error("Return to the installed 3D view");
      sequence.current++;
      flushSync(() => {
        setFitProbe(null);
        setGeometry(params);
        dispatchVisibility({
          type: "show",
          ids: params.entities.map((e: { ref: { id: string } }) => e.ref.id),
        });
      });
    } else if (method === "show_fit_probe") {
      if (previewActive || compareMode !== "off" || sectionView)
        throw new Error(
          "Return to the installed 3D view before showing a fit probe",
        );
      clearGeometry();
      flushSync(() => setFitProbe({ ...params, index: params.worst }));
    } else if (method === "clear_fit_probe") {
      flushSync(() => setFitProbe(null));
    } else if (method === "show_measurement") {
      if (previewActive)
        throw new Error("Return to the installed pose before measuring");
      expand(params.ids, true);
      forcedMeasurement.current = params;
      flushSync(() => {
        setPartName(null);
        setSelectedConnection(null);
        setSelected([...params.ids]);
        setMeasurement(params);
        dispatchVisibility({ type: "show", ids: params.ids });
      });
    } else if (method === "show_section_view") {
      if (previewActive)
        throw new Error(
          "Return to the installed pose before showing a 2D view",
        );
      flushSync(() => setSectionView(params));
    } else if (method === "clear_section_view") {
      flushSync(() => setSectionView(null));
    } else if (method === "present_review") {
      const ids = expand(params.notes.map((n: Annotation) => n.target!));
      const noteIds = new Set(params.notes.map((n: Annotation) => n.id));
      if (
        annotations.filter((a) => !noteIds.has(a.id)).length +
          params.notes.length >
        100
      )
        throw new Error("Limit of 100 annotations; clear some first");
      if (params.focus && !viewportApi.current?.camera())
        throw new Error("Viewport is loading");
      if (previewActive)
        throw new Error(
          "Return to the installed pose before presenting attached notes",
        );
      flushSync(() => {
        setAnnotations((before) => [
          ...before.filter((a) => !noteIds.has(a.id)),
          ...params.notes.map((n: Annotation) => ({
            ...n,
            space: "world",
            author: params.author ?? "agent",
          })),
        ]);
        setHighlights({ ids, color: params.notes[0].color });
        setNoteRows(
          (before) =>
            new Set([
              ...before,
              ...params.notes.map((n: Annotation) => n.target!),
            ]),
        );
        if (params.focus) {
          // Reveal within the existing visibility context; unlike isolate, this is not a toggle.
          dispatchVisibility({ type: "show", ids });
          setHardwareView((before) => ({ ...before, mode: "all" }));
        }
      });
      if (params.focus) viewportApi.current?.focus(ids);
    } else if (method === "focus_ids") {
      const ids = expand(params.ids ?? []);
      if (ids.length) {
        dispatchVisibility({ type: "show", ids });
        viewportApi.current?.focus(ids);
      }
      await waitForFrame();
      return { focused: ids };
    } else if (method === "annotate") {
      if (
        annotations.length >= 100 &&
        !annotations.some((a) => a.id === params.id)
      )
        throw new Error("Limit of 100 annotations; clear some first");
      if (params.target && !nodes.has(params.target))
        throw new Error(`Unknown annotation target: ${params.target}`);
      const { revision: _, author: noteAuthor, ...annotation } = params;
      flushSync(() =>
        setAnnotations((before) => [
          ...before.filter((a) => a.id !== annotation.id),
          { ...annotation, author: noteAuthor ?? "agent" },
        ]),
      );
    } else if (method === "clear_annotations") {
      flushSync(() =>
        setAnnotations((before) =>
          params.id ? before.filter((a) => a.id !== params.id) : [],
        ),
      );
    } else throw new Error(`Unknown view operation: ${method}`);
    // Wait for React, viewer effects and the compositor before acknowledging.
    await waitForFrame();
    return controlHandler.current({ method: "get_state", params: {} });
  };

  const addNote = (target: string) => {
    if (annotations.length >= 100) {
      setNotice("Limit of 100 annotations; clear some first");
      return;
    }
    setEditingAnnotation({
      id: crypto.randomUUID(),
      target,
      text: "",
      space: "world",
      color: "#a2dec5",
    });
  };
  const deleteNote = (id: string) =>
    setAnnotations((before) => before.filter((a) => a.id !== id));
  const moveNote = (id: string, offset: [number, number]) =>
    setAnnotations((before) =>
      before.map((a) => (a.id === id ? { ...a, offset } : a)),
    );
  const saveNote = (annotation: Annotation) => {
    const tagged = { ...annotation, author: "user" };
    setAnnotations((before) => [
      ...before.filter((a) => a.id !== tagged.id),
      tagged,
    ]);
    if (tagged.target)
      setNoteRows((before) => new Set([...before, tagged.target!]));
    void window.cadkit
      .recordUserAction({
        type: "annotate",
        id: tagged.id,
        target: tagged.target ?? null,
        text: tagged.text.slice(0, 200),
      })
      .catch(() => {});
    setEditingAnnotation(null);
  };

  function tree(node: TreeNode, depth = 0): React.ReactNode {
    const childIds = leaves(node).map((c) => c.id);
    const hasChangedDescendant = Boolean(
      sceneDiff && childIds.some((id) => Boolean(sceneDiff.byId[id])),
    );
    if (changedOnly && sceneDiff && !hasChangedDescendant) return null;
    if (
      search &&
      !leaves(node).some((c) =>
        `${c.name} ${c.part ?? ""} ${c.material}`
          .toLowerCase()
          .includes(search.toLowerCase()),
      ) &&
      !node.name.includes(search.toLowerCase())
    )
      return null;
    const allHidden = childIds.every((id) => hidden.has(id));
    const isAssembly = node.kind === "assembly";
    const isCollapsed = collapsed.has(node.id) && !search && !changedOnly;
    const diffStatus = !isAssembly ? sceneDiff?.byId[node.id] : undefined;
    const modifiedDetail = !isAssembly
      ? sceneDiff?.modifiedById[node.id]
      : undefined;
    const failures =
      mechanicalReport?.findings.filter(
        (f) =>
          f.status === "fail" &&
          f.component_ids.some((id) => childIds.includes(id)),
      ) ?? [];
    const notes = annotations.filter((a) => a.target === node.id);
    const notesOpen = noteRows.has(node.id);
    return (
      <div key={node.id} className="tree-node">
        <div
          className={`tree-row ${selected.includes(node.id) ? "selected" : ""} ${allHidden ? "hidden-object" : ""}`}
          style={{ paddingLeft: 10 + depth * 15 }}
          data-node-id={node.id}
          data-diff-status={diffStatus}
        >
          {isAssembly ? (
            <button
              className="chevron"
              aria-label={`${isCollapsed ? "Expand" : "Collapse"} ${node.name}`}
              onClick={() => toggleCollapsed(node.id)}
            >
              {isCollapsed ? (
                <ChevronRight size={13} />
              ) : (
                <ChevronDown size={13} />
              )}
            </button>
          ) : (
            <span className="tree-indent" />
          )}
          <button
            className="tree-label"
            title={node.name}
            aria-label={`Select ${node.name}`}
            onClick={(event) =>
              isAssembly
                ? toggleCollapsed(node.id)
                : pick(
                    node.id,
                    event.shiftKey || event.ctrlKey || event.metaKey,
                  )
            }
            onDoubleClick={() => {
              if (!isAssembly && !allHidden) {
                viewportApi.current?.focus([node.id]);
              }
            }}
          >
            {isAssembly ? (
              <Boxes size={15} />
            ) : isHardware(node) ? (
              <Nut size={14} />
            ) : (
              <Box
                size={14}
                style={{ color: node.part ? "var(--accent)" : "var(--muted)" }}
              />
            )}
            <span>{title(node.name)}</span>
          </button>
          {Object.entries(scene?.project.variants ?? {})
            .filter(
              ([, choice]) => (choice.scope ?? scene?.tree.id) === node.id,
            )
            .map(([key, choice]) => (
              <span key={key} className="tree-variant">
                <select
                  aria-label={`Variant ${choice.label}`}
                  title={choice.label}
                  value={variantSelection[key] ?? choice.default}
                  onChange={(event) => {
                    const value = event.target.value;
                    const request = ++variantRequest.current;
                    setVariantSelection((before) => ({
                      ...before,
                      [key]: value,
                    }));
                    void window.cadkit
                      .setVariants({ [key]: value })
                      .catch((error) => {
                        if (
                          request !== variantRequest.current ||
                          String(error).includes("superseded")
                        )
                          return;
                        setVariantSelection(
                          scene?.project.variant_selection ?? {},
                        );
                        setStatus({ phase: "error", message: String(error) });
                      });
                  }}
                >
                  {choice.options.map((option) => (
                    <option key={option} value={option}>
                      {title(option)}
                    </option>
                  ))}
                </select>
                <ChevronDown size={12} aria-hidden="true" />
              </span>
            ))}
          {isAssembly && hasChangedDescendant && isCollapsed && (
            <span className="diff-dot" title="Contains changes" />
          )}
          {diffStatus && (
            <span
              className={`diff-badge ${diffStatus}`}
              title={
                diffStatus === "added"
                  ? "Added"
                  : modifiedDetail
                    ? formatComponentDiffTitle(modifiedDetail)
                    : "Modified"
              }
            >
              {diffStatus === "added" ? "+" : "~"}
            </span>
          )}
          {isAssembly && (
            <small className="tree-count">{childIds.length}</small>
          )}
          {failures.length > 0 && (
            <button
              className="tree-warning"
              title={`${failures.length} failed assembly checks`}
              aria-label={`Assembly findings for ${node.name}`}
              onClick={() => {
                setTab("connections");
                showFinding(failures[0]);
              }}
            >
              <AlertTriangle size={13} />
            </button>
          )}
          <button
            className={`tree-note ${notes.length ? "has-notes" : ""}`}
            title={notes.length ? `${notes.length} notes` : "Add note"}
            aria-label={
              notes.length ? `Notes for ${node.name}` : `Annotate ${node.name}`
            }
            aria-expanded={notes.length ? notesOpen : undefined}
            onClick={() => {
              if (!notes.length) addNote(node.id);
              else
                setNoteRows((before) => {
                  const next = new Set(before);
                  next.has(node.id) ? next.delete(node.id) : next.add(node.id);
                  return next;
                });
            }}
          >
            <MessageSquare size={13} />
            {notes.length > 0 && <small>{notes.length}</small>}
          </button>
          <button
            className="tree-isolate"
            title={
              isIsolated(visibility, childIds)
                ? "Restore visibility"
                : `Isolate ${title(node.name)}`
            }
            aria-label={`Isolate ${node.name}`}
            aria-pressed={isIsolated(visibility, childIds)}
            onClick={() => isolate(childIds)}
          >
            <Crosshair size={13} />
          </button>
          <button
            className="visibility"
            title={allHidden ? "Show" : "Hide"}
            aria-label={`${allHidden ? "Show" : "Hide"} ${node.name}`}
            aria-pressed={!allHidden}
            onClick={() => toggleVisibility(node)}
          >
            {allHidden ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
        {notesOpen && notes.length > 0 && (
          <div
            className="tree-notes"
            data-notes-for={node.id}
            style={{ marginLeft: 20 + depth * 15 }}
          >
            {notes.map((a) => (
              <AnnotationCard
                key={a.id}
                compact
                annotation={a}
                onEdit={() => setEditingAnnotation(a)}
                onDelete={() => deleteNote(a.id)}
              />
            ))}
            <button
              className="add-tree-note"
              title="Add note"
              aria-label={`Add note to ${node.name}`}
              onClick={() => addNote(node.id)}
            >
              <Plus size={13} />
            </button>
          </div>
        )}
        {isAssembly &&
          !isCollapsed &&
          node.children.map((child) => tree(child, depth + 1))}
      </div>
    );
  }

  const hasContextContent =
    contextView === "checks" ||
    selected.length > 0 ||
    Boolean(part) ||
    Boolean(selectedConnection) ||
    tab === "connections";
  const contextVisible =
    !activeGuide && inspectorOpen && (contextPinned || hasContextContent);

  const changePair = (next: string[]) => {
    setSelectedConnection(null);
    setContextView("selection");
    setBackTarget(null);
    setPartName(null);
    setSelected(next);
  };

  const groups = useMemo(
    () => [...new Set(scene?.project.parts.map((p) => p.group) ?? [])],
    [scene],
  );
  return (
    <div className="app-shell">
      {scene && review && reviewView && (
        <ReviewDialog
          scene={scene}
          review={review}
          view={reviewView}
          theme={theme}
          selected={selected}
          onClose={() => setReviewView(null)}
          onView={setReviewView}
          onInspect={async ({ rule, targets }) => {
            if (!canPick) throw new Error("Return to the installed 3D view");
            if (rule.metric === "pitch") {
              if (!targets) throw new Error("Hole sites unavailable");
              await window.cadkit.design("select_geometry", {
                revision: scene.revision,
                targets,
                show: true,
              });
            } else if (rule.metric === "min_gap") {
              await window.cadkit.design("probe_fit", {
                revision: scene.revision,
                ids: rule.ids,
                travel: rule.travel,
                steps: rule.steps,
                show: true,
              });
            } else {
              if (!scene.components.some((c) => c.id === rule.ids[0]))
                throw new Error("Component missing");
              pick(rule.ids[0]);
              viewportApi.current?.focus(rule.ids);
            }
            dispatchVisibility({ type: "show", ids: rule.ids });
            setReviewView(null);
          }}
        />
      )}
      <header className="app-header">
        <button
          className="icon-button"
          title="Home"
          aria-label="Home"
          onClick={onHome}
        >
          <Home size={18} />
        </button>
        <div className="brand">
          <span className="brand-mark">
            <Boxes size={22} />
          </span>
          <strong>cadkit</strong>
        </div>
        <div className="project-breadcrumb">
          <span>/</span>
          <details className="project-menu">
            <summary>
              <Box size={15} />
              {title(scene?.project.name ?? "Project")}
              <ChevronDown size={13} />
            </summary>
            <div className="project-menu-actions">
              <button
                onClick={(event) => {
                  event.currentTarget
                    .closest("details")
                    ?.removeAttribute("open");
                  onOpen();
                }}
              >
                <FolderOpen size={15} />
                Open project…
              </button>
              <button
                onClick={(event) => {
                  event.currentTarget
                    .closest("details")
                    ?.removeAttribute("open");
                  projectSettings();
                }}
              >
                <Settings2 size={15} />
                Project settings…
              </button>
              <button
                disabled={!scene || status.phase !== "ready"}
                onClick={(event) => {
                  event.currentTarget
                    .closest("details")
                    ?.removeAttribute("open");
                  if (scene) savePreview(scene.revision, true);
                }}
              >
                <Image size={15} />
                Use current view as preview
              </button>
            </div>
          </details>
        </div>
        <div className="header-actions">
          <span className="watch-label" title="Watching source">
            <span className="live-dot" />
          </span>
          {review && (
            <button
              className="icon-button review-toggle"
              aria-label="Design review"
              title="Design review"
              onClick={() => setReviewView({})}
            >
              <GitCompareArrows size={17} />
              {review.error ||
              review.results.some((r) => r.status !== "pass") ? (
                <b className="attention">!</b>
              ) : (
                !!review.proposals.length && <b>{review.proposals.length}</b>
              )}
            </button>
          )}
          <AgentHeaderControls
            seen={agentSeen}
            agents={agents}
            follow={agentControl.follow}
            followAuthor={agentControl.followAuthor}
            blockedUntil={agentControl.blockedUntil}
            entries={agentHistory}
            open={activityOpen}
            recentVote={recentVote}
            onOpenChange={setActivityOpen}
            onFollow={setFollow}
            onVote={submitVote}
            onSelectEntry={focusActivityEntry}
            onClearHistory={() => setAgentHistory([])}
            onDismissAgent={(author) =>
              void window.cadkit
                .dismissAgent(author)
                .catch((e) => setNotice(e.message))
            }
          />
          <button
            className="icon-button"
            title="Copy MCP connection config"
            aria-label="Copy MCP connection config"
            onClick={() =>
              void window.cadkit
                .copyMcpConfig()
                .then(() => setNotice("MCP config copied"))
            }
          >
            <Plug size={17} />
          </button>
          <button
            className="icon-button"
            title="Render"
            aria-label="Render"
            disabled={!scene}
            onClick={() => setRenderOpen(true)}
          >
            <Image size={17} />
          </button>
          <button
            className="icon-button"
            title="Print"
            aria-label="Print"
            disabled={!scene}
            onClick={() =>
              setPrintParts(
                scene?.project.parts
                  .filter((p) => p.production && p.quantity > 0)
                  .map((p) => p.name) ?? [],
              )
            }
          >
            <Printer size={17} />
          </button>
          <button
            className="quiet-button"
            disabled={status.phase === "building"}
            onClick={rebuild}
          >
            <RefreshCw
              size={15}
              className={status.phase === "building" ? "spin" : ""}
            />{" "}
            Rebuild
          </button>
          <button
            className="icon-button theme-button"
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            onClick={() => onTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
          </button>
        </div>
      </header>
      <div
        className={`workspace${contextVisible ? "" : " inspector-collapsed"}`}
      >
        <aside className="navigator">
          <div className="panel-heading">
            <span>PROJECT</span>
            <span className="count-badge">
              {scene?.components.length ?? "—"} objects
            </span>
          </div>
          <div className="tabs">
            <button
              className={tab === "assembly" ? "active" : ""}
              onClick={() => setTab("assembly")}
            >
              <Layers3 size={15} />
              Assembly
            </button>
            <button
              className={tab === "parts" ? "active" : ""}
              onClick={() => setTab("parts")}
            >
              <Box size={15} />
              Parts <small>{scene?.project.parts.length ?? 0}</small>
            </button>
            <button
              className={tab === "connections" ? "active" : ""}
              title="Joints, interfaces and fastenings"
              aria-label="Connections"
              onClick={() => setTab("connections")}
            >
              <Link2 size={15} />
              <span className="connections-tab-label">Connections</span>
            </button>
            {!!scene?.guides?.length && (
              <button
                className={tab === "guides" ? "active" : ""}
                onClick={() => setTab("guides")}
              >
                Guides
              </button>
            )}
          </div>
          {tab !== "guides" && (
            <div className="search">
              <Search size={14} />
              <input
                aria-label="Search objects and parts"
                placeholder="Search…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <kbd>⌕</kbd>
            </div>
          )}
          {tab !== "guides" &&
            sceneDiff &&
            (sceneDiff.totalChanged > 0 ||
              Object.keys(sceneDiff.connections).length > 0) && (
              <div className="diff-filter-bar" data-testid="diff-filter-bar">
                <button
                  className={`diff-filter-chip${changedOnly ? " active" : ""}`}
                  aria-pressed={changedOnly}
                  aria-label="Filter changed items"
                  data-testid="diff-filter-toggle"
                  onClick={() => setChangedOnly((v) => !v)}
                >
                  Changed <small>{sceneDiff.totalChanged}</small>
                </button>
                <span className="diff-counts" title={sceneDiff.summary}>
                  {sceneDiff.added.length > 0 && (
                    <span className="diff-count added">
                      +{sceneDiff.added.length}
                    </span>
                  )}
                  {sceneDiff.modified.length > 0 && (
                    <span className="diff-count modified">
                      ~{sceneDiff.modified.length}
                    </span>
                  )}
                  {sceneDiff.removed.length > 0 && (
                    <span className="diff-count removed">
                      −{sceneDiff.removed.length}
                    </span>
                  )}
                </span>
                <button
                  className="diff-dismiss"
                  aria-label="Clear diff"
                  title="Clear diff"
                  data-testid="diff-dismiss"
                  onClick={() => {
                    setChangedOnly(false);
                    setDiffDismissed(true);
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            )}
          <div className="navigation-content">
            {scene && activeGuide && (
              <GuidePanel
                key={scene.revision}
                scene={scene}
                guide={activeGuide}
                stepIndex={guideStepIndex}
                onGuide={(id) => {
                  setGuideId(id);
                  setGuideStepIndex(-1);
                }}
                onStep={setGuideStepIndex}
                onReplay={() => setGuideReplay((n) => n + 1)}
              />
            )}
            {scene && tab === "assembly" && tree(scene.tree)}
            {scene &&
              tab === "assembly" &&
              sceneDiff &&
              sceneDiff.removed.length > 0 && (
                <section
                  className="diff-removed-section"
                  data-testid="diff-removed-list"
                >
                  <h3>Removed</h3>
                  {sceneDiff.removed
                    .filter(
                      (c) =>
                        !search ||
                        `${c.name} ${c.part ?? ""} ${c.material}`
                          .toLowerCase()
                          .includes(search.toLowerCase()),
                    )
                    .map((c) => (
                      <button
                        key={c.id}
                        className="tree-row diff-removed-row"
                        data-node-id={c.id}
                        data-diff-status="removed"
                        title="Show ghost overlay"
                        aria-label={`Removed ${c.name}`}
                        onClick={() =>
                          setCompareMode((mode) =>
                            mode === "off" ? "ghost" : mode,
                          )
                        }
                      >
                        <Box size={14} />
                        <span>{title(c.name)}</span>
                        <span className="diff-badge removed">−</span>
                      </button>
                    ))}
                </section>
              )}
            {scene && tab === "connections" && (
              <ConnectionsPanel
                mechanics={mechanics}
                selected={selectedConnection}
                search={search}
                diff={sceneDiff}
                changedOnly={changedOnly}
                report={mechanicalReport}
                onSelect={selectConnection}
                onValidate={() => void runValidation().catch(() => {})}
                validating={validating}
              />
            )}
            {scene &&
              tab === "parts" &&
              groups.map((group) => {
                const items = scene.project.parts.filter((p) => {
                  if (
                    p.group !== group ||
                    !`${p.name} ${p.material}`
                      .toLowerCase()
                      .includes(search.toLowerCase())
                  )
                    return false;
                  if (!changedOnly || !sceneDiff) return true;
                  return scene.components.some(
                    (c) => c.part === p.name && Boolean(sceneDiff.byId[c.id]),
                  );
                });
                if (!items.length && changedOnly) return null;
                return (
                  <section className="parts-group" key={group}>
                    <h3>{title(group)}</h3>
                    {items.map((p) => {
                      const partStatuses = sceneDiff
                        ? scene.components
                            .filter((c) => c.part === p.name)
                            .map((c) => sceneDiff.byId[c.id])
                            .filter(Boolean)
                        : [];
                      const partDiffStatus = partStatuses.includes("modified")
                        ? "modified"
                        : partStatuses.includes("added")
                          ? "added"
                          : undefined;
                      return (
                        <button
                          className={`part-row ${part?.name === p.name ? "active" : ""}`}
                          key={p.name}
                          data-diff-status={partDiffStatus}
                          onClick={() => {
                            setPartName(p.name);
                            setSelectedConnection(null);
                            resetPreview();
                            setSelected(
                              scene.components
                                .filter((c) => c.part === p.name)
                                .map((c) => c.id)
                                .slice(0, 1),
                            );
                          }}
                          onDoubleClick={() => {
                            const ids = scene.components
                              .filter(
                                (c) => c.part === p.name && !hidden.has(c.id),
                              )
                              .map((c) => c.id);
                            if (ids.length) viewportApi.current?.focus(ids);
                          }}
                        >
                          <Box size={15} />
                          <span>
                            {title(p.name)}
                            <small>
                              {p.material} ·{" "}
                              {p.production ? "Production" : "Optional"}
                            </small>
                          </span>
                          {partDiffStatus && (
                            <span
                              className={`diff-badge ${partDiffStatus}`}
                              title={
                                partDiffStatus === "added"
                                  ? "Added"
                                  : "Modified"
                              }
                            >
                              {partDiffStatus === "added" ? "+" : "~"}
                            </span>
                          )}
                          <em>×{p.quantity}</em>
                        </button>
                      );
                    })}
                  </section>
                );
              })}
            {!scene && (
              <div className="navigation-empty">
                <Boxes size={25} />
              </div>
            )}
          </div>
          {scene && !activeGuide && (
            <HardwareControls
              view={hardwareView}
              count={scene.components.filter(isHardware).length}
              canPreview={scene.components.some((c) =>
                c.metadata?.preview_offset_mm?.some((v) => v !== 0),
              )}
              onChange={(view) => {
                if (view.previewProgress) motionPlayer?.reset();
                setHardwareView(view);
              }}
            />
          )}
          <div className="navigator-footer">
            <span>
              {scene ? scene.components.length - hidden.size : 0} visible
            </span>
            <button
              onClick={() => {
                if (activeGuide) setTab("assembly");
                dispatchVisibility({ type: "showAll" });
                setHardwareView((before) => ({ ...before, mode: "all" }));
              }}
            >
              Show all <Eye size={13} />
            </button>
          </div>
        </aside>
        <main
          className="canvas-panel"
          style={
            {
              "--agent-extra": `${Math.max(0, Math.min(3, presence.length) - 1) * 36 + (pendingNote && presence.length ? 39 : 0)}px`,
            } as React.CSSProperties
          }
        >
          <AgentPresenceBar
            presence={presence}
            follow={agentControl.follow}
            followAuthor={agentControl.followAuthor}
            hidden={capturing}
            recentVote={recentVote}
            pendingNote={pendingNote}
            onFollow={setFollow}
            onTakeOver={takeOver}
            onVote={submitVote}
            onSubmitNote={submitFeedbackNote}
            onDismissNote={dismissFeedbackNote}
          />
          {!activeGuide && (
            <button
              className="inspector-toggle"
              aria-label={
                contextVisible ? "Collapse inspector" : "Expand inspector"
              }
              title={contextVisible ? "Collapse inspector" : "Expand inspector"}
              aria-expanded={contextVisible}
              aria-controls="inspector-panel"
              onClick={() => {
                if (!contextVisible && !contextPinned && !hasContextContent) {
                  setContextPinned(true);
                  localStorage.setItem("cadkit.context.pinned", "true");
                  setInspectorOpen(true);
                  localStorage.setItem("cadkit.inspector", "open");
                  return;
                }
                toggleInspector();
              }}
            >
              {contextVisible ? (
                <ChevronRight size={16} />
              ) : (
                <ChevronLeft size={16} />
              )}
            </button>
          )}
          {scene ? (
            <Suspense
              fallback={
                <div className="loading-scene" role="status">
                  Opening 3D view…
                </div>
              }
            >
              <Viewport
                pickMode={canPick ? pickMode : "object"}
                onMode={(mode) => {
                  setPickMode(mode);
                  if (mode === "object") clearGeometry();
                }}
                geometry={canPick ? geometry : null}
                onClearGeometry={clearGeometry}
                onGeometry={pickGeometry}
                onSaveProbe={saveRule}
                fitProbe={
                  previewActive || compareMode !== "off" || sectionView
                    ? null
                    : fitProbe
                }
                onFitSample={(index) => {
                  if (!fitProbe) return;
                  setFitProbe(index === null ? null : { ...fitProbe, index });
                  void window.cadkit
                    .recordUserAction({
                      type: "fit_sample",
                      author: fitProbe.author,
                      ids: fitProbe.ids,
                      index,
                      revision: fitProbe.revision,
                    })
                    .catch(() => {});
                }}
                sectionView={
                  previewActive || compareMode === "before" ? null : sectionView
                }
                onCloseSection={() => setSectionView(null)}
                onSectionPick={(id) =>
                  setHighlights({ ids: [id], color: "#f1c789" })
                }
                scene={
                  compareMode === "before" && baselineScene
                    ? baselineScene
                    : scene
                }
                retainSceneKey={
                  baselineScene
                    ? `${baselineScene.source_generation ?? 0}:${baselineScene.geometry_revision ?? baselineScene.revision}`
                    : undefined
                }
                compareAvailable={Boolean(baselineScene && !activeGuide)}
                compareMode={activeGuide ? "off" : compareMode}
                baselinePinned={baselinePinned}
                onCompareModeChange={(mode) => {
                  if (mode !== "off" && !baselineScene) return;
                  setCompareMode(mode);
                  void window.cadkit
                    .recordUserAction({ type: "compare", mode })
                    .catch(() => {});
                }}
                onToggleBaselinePin={() => setBaselinePinned((v) => !v)}
                ghostScene={baselineScene}
                ghostTargets={ghostTargets}
                diffPulse={diffPulse}
                theme={theme}
                hidden={hidden}
                selected={selected}
                measurement={
                  previewActive || compareMode === "before" ? null : measurement
                }
                measuring={measuring}
                measureError={measureError}
                measureOpen={
                  !activeGuide && compareMode !== "before" && measureOpen
                }
                onMeasureToggle={() => setMeasureOpen((open) => !open)}
                onChangePair={changePair}
                previewOffsets={compareMode === "before" ? new Map() : offsets}
                previewActive={previewActive}
                motionPlayer={
                  activeGuide || compareMode === "before" ? null : motionPlayer
                }
                motionActive={
                  !activeGuide && compareMode !== "before" && motionActive
                }
                motionOpen={
                  !activeGuide && compareMode !== "before" && motionOpen
                }
                onMotionToggle={() => setMotionOpen((open) => !open)}
                onMotionStart={resetHardwarePreview}
                guide={guidePresentation}
                onResetPreview={resetPreview}
                connectionGuides={
                  !motionActive && connection && "origin" in connection
                    ? [{ origin: connection.origin, axis: connection.axis }]
                    : connection && "sites" in connection
                      ? connection.sites
                      : []
                }
                annotations={motionActive || activeGuide ? [] : annotations}
                agentCursors={motionActive || activeGuide ? [] : agentCursors}
                hideAgentOverlay={capturing}
                clip={clip}
                onClipChange={(next) => {
                  setClip(next);
                  void window.cadkit
                    .recordUserAction({
                      type: "clip",
                      enabled: next.enabled,
                      mode: next.mode,
                    })
                    .catch(() => {});
                }}
                highlights={
                  activeGuide
                    ? {
                        ids: (guideStep?.active ?? []).filter(
                          (id) => !hidden.has(id),
                        ),
                        color: "#f1c789",
                      }
                    : motionActive
                      ? { ids: [], color: highlights.color }
                      : hoverHighlightIds.length > 0
                        ? { ids: hoverHighlightIds, color: "#f1c789" }
                        : highlights
                }
                api={viewportApi}
                onClearAnnotations={() => setAnnotations([])}
                onEditAnnotation={setEditingAnnotation}
                onDeleteAnnotation={deleteNote}
                onMoveAnnotation={moveNote}
                onPick={pick}
                onError={setNotice}
                onReady={(revision, timings) => {
                  void window.cadkit
                    .viewportReady({ revision, ...timings })
                    .catch(() => {});
                  savePreview(revision);
                  window.requestIdleCallback(
                    () => {
                      if (currentRevision.current === revision)
                        void window.cadkit
                          .warmVariants(revision)
                          .catch(() => {});
                    },
                    { timeout: 3000 },
                  );
                }}
              />
            </Suspense>
          ) : (
            <div className="loading-scene">
              <div className="loading-logo">
                <Boxes size={40} />
              </div>
              <h1>{status.phase === "error" ? "Build failed" : "Building…"}</h1>
              <p>{status.message}</p>
              {status.phase === "error" && (
                <div className="project-recovery-actions">
                  <button className="primary-button" onClick={rebuild}>
                    Try again
                  </button>
                  <button className="quiet-button" onClick={projectSettings}>
                    Project settings…
                  </button>
                  <button className="quiet-button" onClick={onHome}>
                    Home
                  </button>
                </div>
              )}
            </div>
          )}
          {scene && status.phase === "building" && (
            <div className="build-toast">
              <RefreshCw size={14} className="spin" />
              {status.message}
            </div>
          )}
          {status.phase === "error" && scene && (
            <div className="error-banner">
              <strong>Build failed · showing the last successful model</strong>
              <p>{status.message}</p>
              <button onClick={rebuild}>Retry</button>
              <button onClick={projectSettings}>Project settings…</button>
            </div>
          )}
          {notice && (
            <div className="notice">
              {notice}
              <button aria-label="Dismiss notice" onClick={() => setNotice("")}>
                <X size={15} />
              </button>
            </div>
          )}
        </main>
        <ContextPanel
          open={contextVisible}
          pinned={contextPinned}
          onTogglePin={toggleContextPin}
          contextView={contextView}
          onOpenChecks={() => {
            setContextView("checks");
            setInspectorOpen(true);
            localStorage.setItem("cadkit.inspector", "open");
          }}
          onCloseChecks={() => setContextView("selection")}
          canBack={Boolean(backTarget && selectedConnection)}
          onBack={() => {
            if (!backTarget) return;
            setSelectedConnection(null);
            setSelected(backTarget.selected);
            setPartName(backTarget.partName);
            setBackTarget(null);
            setHoverHighlightIds([]);
          }}
          tab={tab}
          scene={scene}
          mechanics={mechanics}
          mechanicalReport={mechanicalReport}
          validating={validating}
          validationError={validationError}
          onRunValidation={() => void runValidation().catch(() => {})}
          onShowFinding={showFinding}
          selected={selected}
          chosen={chosen ?? null}
          part={part ?? null}
          connection={connection ?? null}
          selectedConnection={selectedConnection}
          onSelectConnection={(kind, id) =>
            selectConnection(kind, id, true, true)
          }
          onPick={pick}
          onClearSelection={() => {
            setSelected([]);
            setPartName(null);
            setSelectedConnection(null);
            setBackTarget(null);
            setHoverHighlightIds([]);
          }}
          visibility={visibility}
          hidden={hidden}
          onIsolate={isolate}
          onToggleComponentHidden={(id) =>
            dispatchVisibility({ type: "toggle", ids: [id] })
          }
          onFocusIds={(ids) => viewportApi.current?.focus(ids)}
          onIsolateConnection={(conn, kind) => {
            setHardwareView((before) => ({
              ...before,
              mode: kind === "fastening" ? "selected" : before.mode,
              previewProgress: 0,
            }));
            isolate(connectionIds(conn));
          }}
          onHoverIds={setHoverHighlightIds}
          onAddNote={addNote}
          measurement={measurement}
          measuring={measuring}
          measureError={measureError}
          previewActive={previewActive}
          onResetPreview={resetPreview}
          exporting={exporting}
          onExportPart={() => void exportPart()}
          onPrintPart={(name) => setPrintParts([name])}
        />
      </div>
      <footer className="status-bar">
        <div>
          <span className={`status-dot ${status.phase}`} />
          <span title={status.message}>
            {status.phase === "ready"
              ? "Build up to date"
              : status.phase === "building"
                ? status.message
                : status.phase === "error"
                  ? "Build needs attention"
                  : status.message}
          </span>
        </div>
        <div>
          {scene && (
            <>
              <span>
                {scene.components.filter((c) => c.geometry === "native").length}{" "}
                native
              </span>
              <span>
                {scene.components.filter((c) => c.geometry === "mesh").length}{" "}
                mesh
              </span>
              <span className="status-divider" />
              <span>{scene.build_seconds.toFixed(1)}s build</span>
            </>
          )}
          <span className="status-divider" />
          {scene && (
            <button
              className="status-validation"
              onClick={() => {
                setContextView("checks");
                setInspectorOpen(true);
                localStorage.setItem("cadkit.inspector", "open");
                void runValidation().catch(() => {});
              }}
              title="Check declared connections and installed collisions"
            >
              <ShieldCheck size={12} />
              {validating
                ? "Checking…"
                : mechanicalReport
                  ? `${mechanicalReport.scope ? "Parts · " : ""}${mechanicalReport.findings.filter((f) => f.status === "fail").length} failed · ${mechanicalReport.findings.filter((f) => f.status === "unverified").length} not verified`
                  : "Not checked"}
            </button>
          )}
          <span>CadQuery · three-cad-viewer</span>
        </div>
      </footer>
      {editingAnnotation && (
        <AnnotationEditor
          key={editingAnnotation.id}
          annotation={editingAnnotation}
          targetName={
            editingAnnotation.target
              ? title(nodes.get(editingAnnotation.target)?.name ?? "")
              : undefined
          }
          onSave={saveNote}
          onClose={() => setEditingAnnotation(null)}
        />
      )}
      {exportReview && (
        <MechanicalReview
          report={exportReview.report}
          scene={scene ?? undefined}
          part={exportReview.part}
          onClose={() => setExportReview(null)}
          onProceed={(reason) => {
            const name = exportReview.part;
            setExportReview(null);
            void doExport(name, reason);
          }}
        />
      )}
      {scene && renderOpen && (
        <RenderPanel
          scene={scene}
          sessionId={active.sessionId}
          visible={scene.components
            .filter((c) => !hidden.has(c.id))
            .map((c) => c.id)}
          selected={selected}
          ready={status.phase === "ready" && !previewActive}
          onClose={() => setRenderOpen(false)}
        />
      )}
      {scene && printParts && (
        <SlicerPanel
          scene={scene}
          initialParts={printParts}
          onClose={() => setPrintParts(null)}
        />
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);

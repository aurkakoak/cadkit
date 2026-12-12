import { batchPaints } from "./viewportPaint";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Display,
  Viewer,
  isInstancedFormat,
  decodeInstancedFormat,
} from "three-cad-viewer";
import {
  AnnotationOverlay,
  type AnnotationOverlayApi,
} from "./AnnotationOverlay";
import {
  AgentCursorOverlay,
  type AgentCursorOverlayApi,
} from "./AgentCursorOverlay";
import {
  ArrowHelper,
  Box3,
  Box3Helper,
  BufferGeometry,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  Matrix4,
  MOUSE,
  OrthographicCamera,
  Raycaster,
  SphereGeometry,
  Vector2,
  Vector3,
} from "three";
import {
  Axis3D,
  Box,
  Focus,
  Grid2X2,
  Layers2,
  LocateFixed,
  Pin,
  PinOff,
  Play,
  Ruler,
  CircleHelp,
  Eraser,
  Scissors,
} from "lucide-react";
import type {
  Snapshot,
  Theme,
  Measurement,
  FitProbe,
  Annotation,
  AgentCursorState,
  ClipState,
  CompareMode,
  DiffStatus,
  ViewportApi,
  Vector,
  ViewportTimings,
  CameraPose,
} from "./types";

import type { MotionPlayer } from "./motion";
import { transforms } from "./motionTransforms";
import { displaySnapshot } from "./mechanics";
import { SectionView } from "./SectionView";
import { ClipPanel } from "./ClipPanel";
import { MotionPanel } from "./MotionPanel";
import { SpatialPanel, spatialOverlay } from "./Spatial";
import type { GeometrySelection, PickMode } from "./types";
import { FitPanel, fitOverlay } from "./FitPanel";
import { MeasureHud } from "./MeasureHud";
import {
  activeThreeClipPlanes,
  applyClipToViewer,
  defaultClipState,
  isPointVisibleInClip,
  sceneBounds,
} from "./clip";
import {
  buildGhostGroup,
  decodeBaselineShapes,
  disposeGhostGroup,
} from "./ghost";
import type { SectionView as Drawing } from "./types";
import { guideCamera, type GuidePresentation } from "./guides";

interface Props {
  pickMode: PickMode;
  onMode: (mode: PickMode) => void;
  geometry: GeometrySelection | null;
  onGeometry: (id: string, point: Vector, multiple: boolean) => void;
  onClearGeometry: () => void;
  onSaveProbe: (rule: import("./types").Rule) => Promise<void>;
  fitProbe: FitProbe | null;
  onFitSample: (index: number | null) => void;
  guide?: GuidePresentation | null;
  sectionView: Drawing | null;
  onCloseSection: () => void;
  onSectionPick: (id: string) => void;
  scene: Snapshot;
  theme: Theme;
  hidden: Set<string>;
  selected: string[];
  measurement: Measurement | null;
  measuring?: boolean;
  measureError?: string;
  measureOpen?: boolean;
  onMeasureToggle?: () => void;
  onChangePair?: (next: string[]) => void;
  annotations: Annotation[];
  agentCursors?: AgentCursorState[];
  hideAgentOverlay?: boolean;
  clip?: ClipState;
  onClipChange?: (next: ClipState) => void;
  retainSceneKey?: string;
  compareAvailable?: boolean;
  compareMode?: CompareMode;
  baselinePinned?: boolean;
  onCompareModeChange?: (mode: CompareMode) => void;
  onToggleBaselinePin?: () => void;
  ghostScene?: Snapshot | null;
  ghostTargets?: Map<string, DiffStatus>;
  diffPulse?: { revision: string; added: string[]; modified: string[] } | null;
  highlights: { ids: string[]; color: string };
  api: React.RefObject<ViewportApi | null>;
  previewOffsets: Map<string, Vector>;
  previewActive?: boolean;
  motionPlayer?: MotionPlayer | null;
  motionActive?: boolean;
  motionOpen?: boolean;
  onMotionToggle?: () => void;
  onMotionStart?: () => void;
  onResetPreview: () => void;
  connectionGuides?: { origin: Vector; axis: Vector }[];
  onClearAnnotations: () => void;
  onEditAnnotation: (annotation: Annotation) => void;
  onDeleteAnnotation: (id: string) => void;
  onMoveAnnotation: (id: string, offset: [number, number]) => void;
  onPick: (id: string, multiple: boolean) => void;
  onError: (message: string) => void;
  onReady?: (revision: string, timings: ViewportTimings) => void;
}

export function sceneViewKey(scene: Snapshot): string {
  return `${scene.source_generation ?? 0}:${scene.geometry_revision ?? scene.revision}`;
}

export function Viewport(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<Viewer | null>(null);
  const views = useRef(
    new Map<
      string,
      { viewer: Viewer; container: HTMLDivElement; dispose: () => void }
    >(),
  );
  const generation = useRef<number | undefined>(undefined);
  const label = useRef<HTMLDivElement>(null);
  const annotationApi = useRef<AnnotationOverlayApi | null>(null);
  const agentCursorApis = useRef(new Map<string, AgentCursorOverlayApi>());
  const focusAnim = useRef<number>(0);
  const latest = useRef(props);
  latest.current = props;
  const [edges, setEdges] = useState(true);
  const [axes, setAxes] = useState(false);
  const [grid, setGrid] = useState(false);
  const [ready, setReady] = useState(0);
  const displayedScene = useMemo(
    () => displaySnapshot(props.scene, props.previewOffsets),
    [props.scene, props.previewOffsets],
  );
  const displayedRef = useRef(displayedScene);
  displayedRef.current = displayedScene;
  const bounds = useMemo(
    () => sceneBounds(displayedScene.components),
    [displayedScene],
  );
  const visibleSelected = props.selected.filter((id) => !props.hidden.has(id));

  const stopCameraAnim = () => {
    if (focusAnim.current) {
      cancelAnimationFrame(focusAnim.current);
      focusAnim.current = 0;
    }
  };

  const animateCamera = (
    viewer: Viewer,
    nextPosition: Vector3,
    nextTarget: Vector3,
    nextZoom: number,
  ) => {
    if (!viewer.ready || instance.current !== viewer) return;
    stopCameraAnim();
    const pose = viewer.getCameraLocationSettings();
    const quat = viewer.getCameraQuaternion();
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      viewer.setCameraLocationSettings(
        nextPosition.toArray(),
        quat,
        nextTarget.toArray(),
        nextZoom,
      );
      viewer.update(true);
      return;
    }
    const fromPos = new Vector3(...pose.position);
    const fromTarget = new Vector3(...pose.target);
    const fromZoom = pose.zoom;
    const started = performance.now();
    const duration = 200;
    const step = (now: number) => {
      if (!viewer.ready || instance.current !== viewer) {
        focusAnim.current = 0;
        return;
      }
      const t = Math.min(1, (now - started) / duration);
      const ease = 1 - Math.pow(1 - t, 3);
      const curPos = fromPos.clone().lerp(nextPosition, ease);
      const curTarget = fromTarget.clone().lerp(nextTarget, ease);
      const curZoom = fromZoom + (nextZoom - fromZoom) * ease;
      viewer.setCameraLocationSettings(
        curPos.toArray(),
        quat,
        curTarget.toArray(),
        curZoom,
      );
      viewer.update(true);
      if (t < 1) focusAnim.current = requestAnimationFrame(step);
      else focusAnim.current = 0;
    };
    focusAnim.current = requestAnimationFrame(step);
  };

  const focusIds = (viewer: Viewer, ids: string[]) => {
    if (!viewer.ready || instance.current !== viewer) return;
    const camera = viewer.camera.camera as OrthographicCamera;
    if (!camera.isOrthographicCamera) return;
    const components = displayedRef.current.components.filter((c) =>
      ids.includes(c.id),
    );
    if (!components.length) return;
    const box = new Box3();
    components.forEach((c) =>
      c.bounds.forEach((p) => box.expandByPoint(new Vector3(...p))),
    );
    const center = box.getCenter(new Vector3());
    const projected = new Box3();
    const inverse = camera.quaternion.clone().invert();
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z])
          projected.expandByPoint(
            new Vector3(x, y, z).sub(center).applyQuaternion(inverse),
          );
    const size = projected.getSize(new Vector3());
    const pose = viewer.getCameraLocationSettings();
    const position = new Vector3(...pose.position)
      .sub(new Vector3(...pose.target))
      .add(center);
    const zoom = Math.min(
      10000,
      Math.max(
        0.001,
        Math.min(
          (camera.right - camera.left) / Math.max(size.x, 0.001),
          (camera.top - camera.bottom) / Math.max(size.y, 0.001),
        ) / 1.5,
      ),
    );
    animateCamera(viewer, position, center, zoom);
  };

  const pickComponentAt = (
    viewer: Viewer,
    clientX: number,
    clientY: number,
  ) => {
    const rectangle = viewer.renderer.domElement.getBoundingClientRect();
    const hit = viewer.idPicker?.pickAt(
      clientX - rectangle.left,
      clientY - rectangle.top,
    );
    if (!hit) return null;
    const component = [...latest.current.scene.components]
      .sort((a, b) => b.id.length - a.id.length)
      .find(
        (c) => hit.info.path === c.id || hit.info.path.startsWith(c.id + "/"),
      );
    if (!component || latest.current.hidden.has(component.id)) return null;
    return component;
  };

  const pointAt = (
    viewer: Viewer,
    clientX: number,
    clientY: number,
    id?: string,
  ) => {
    if (!viewer.ready || instance.current !== viewer) return false;
    const root = id
      ? viewer.nestedGroup?.groups[id]
      : viewer.nestedGroup?.rootGroup;
    if (!root) return false;
    const rect = viewer.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    const ndc = new Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    const meshes: Mesh[] = [];
    root.traverseVisible((object) => {
      if ((object as Mesh).isMesh) meshes.push(object as Mesh);
    });
    if (!meshes.length) return false;
    const raycaster = new Raycaster();
    raycaster.setFromCamera(ndc, viewer.camera.camera);
    const clip = latest.current.clip;
    const hit = raycaster
      .intersectObjects(meshes, false)
      .find((item) => !clip || isPointVisibleInClip(item.point, clip));
    return hit?.point;
  };
  const pivotAt = (viewer: Viewer, clientX: number, clientY: number) => {
    const point = pointAt(viewer, clientX, clientY);
    if (!point) return false;
    const pose = viewer.getCameraLocationSettings();
    const offset = new Vector3(...pose.position).sub(
      new Vector3(...pose.target),
    );
    const nextTarget = point.clone();
    const nextPosition = nextTarget.clone().add(offset);
    animateCamera(viewer, nextPosition, nextTarget, pose.zoom);
    return true;
  };

  useEffect(() => {
    const viewer = instance.current;
    if (!viewer || !ready || !props.clip) return;
    applyClipToViewer(viewer, props.clip);
  }, [props.clip, ready, props.theme]);

  useEffect(() => {
    const viewer = instance.current;
    if (!viewer || !ready) return;
    props.api.current = {
      focus(ids) {
        focusIds(viewer, ids);
      },
      camera(params = {}) {
        const mutating = Object.keys(params).length > 0;
        if (!viewer.ready || instance.current !== viewer) {
          if (mutating) throw new Error("Viewport is loading");
          return null;
        }
        if (!mutating) return viewer.getCameraLocationSettings();
        stopCameraAnim();
        if (params.preset) viewer.presetCamera(params.preset);
        if (params.fit) {
          viewer.centerVisibleObjects();
          viewer.resize();
        }
        if (params.pose) {
          const { position, quaternion, target, zoom } = params.pose;
          viewer.setCameraLocationSettings(position, quaternion, target, zoom);
        }
        if (params.zoom !== undefined) viewer.setCameraZoom(params.zoom);
        viewer.update(true);
        return viewer.getCameraLocationSettings();
      },
      rectangle() {
        const rect = host.current!.getBoundingClientRect();
        return {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      },
    };
    return () => {
      stopCameraAnim();
      props.api.current = null;
    };
  }, [ready]);

  useEffect(() => {
    if (!ready) return;
    const revision = props.scene.revision;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        const timing = viewTiming.current;
        if (timing?.revision === revision)
          latest.current.onReady?.(revision, {
            clone_seconds: timing.clone_seconds,
            decode_seconds: timing.decode_seconds,
            render_seconds: timing.render_seconds,
            viewport_seconds: (performance.now() - timing.started) / 1000,
            viewport_cached: timing.cached,
          });
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [ready]);

  const createView = () => {
    const container = document.createElement("div");
    container.style.cssText = "position:absolute;inset:0";
    host.current!.appendChild(container);
    const display = new Display(container, {
      cadWidth: container.clientWidth,
      height: container.clientHeight,
      treeWidth: 0,
      theme: latest.current.theme,
      pinning: false,
      glass: false,
      tools: false,
      measureTools: false,
      externalMeasurementBackend: true,
      selectTool: false,
      explodeTool: false,
      zscaleTool: false,
      zebraTool: false,
      studioTool: false,
    });
    const viewer = new Viewer(
      display,
      {
        tools: false,
        keymap: {
          shift: "shiftKey",
          ctrl: "ctrlKey",
          meta: "metaKey",
          alt: "altKey",
        },
      },
      null,
    );
    const stopPaints = batchPaints(viewer, (error) =>
      latest.current.onError(error),
    );
    instance.current = viewer;
    let width = container.clientWidth;
    let height = container.clientHeight;
    const observer = new ResizeObserver(() => {
      if (
        instance.current === viewer &&
        container.clientWidth &&
        container.clientHeight &&
        (width !== container.clientWidth || height !== container.clientHeight)
      ) {
        width = container.clientWidth;
        height = container.clientHeight;
        viewer.resizeCadView(width, 0, height);
      }
    });
    observer.observe(container);
    let start = [0, 0];
    const mouseDown = (event: MouseEvent) => {
      // Prevent browser middle-click autoscroll so middle-drag pans cleanly.
      if (event.button === 1) event.preventDefault();
    };
    const down = (event: PointerEvent) => {
      stopCameraAnim();
      start = [event.clientX, event.clientY];
    };
    const wheel = () => {
      stopCameraAnim();
    };
    const up = (event: PointerEvent) => {
      if (Math.hypot(event.clientX - start[0], event.clientY - start[1]) > 4)
        return;
      if (event.button === 1 || (event.button === 0 && event.altKey)) {
        pivotAt(viewer, event.clientX, event.clientY);
        return;
      }
      if (event.button !== 0) return;
      const component = pickComponentAt(viewer, event.clientX, event.clientY);
      if (component) {
        if (latest.current.pickMode !== "object") {
          const point = pointAt(
            viewer,
            event.clientX,
            event.clientY,
            component.id,
          );
          if (point)
            latest.current.onGeometry(
              component.id,
              point.toArray() as Vector,
              event.shiftKey || event.ctrlKey || event.metaKey,
            );
          else latest.current.onError("Select a visible surface");
          return;
        }
        latest.current.onPick(
          component.id,
          event.shiftKey || event.ctrlKey || event.metaKey,
        );
      }
    };
    const dblClick = (event: MouseEvent) => {
      if (
        event.button !== 0 ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      )
        return;
      const component = pickComponentAt(viewer, event.clientX, event.clientY);
      if (component) {
        focusIds(viewer, [component.id]);
      } else {
        stopCameraAnim();
        viewer.centerVisibleObjects();
        viewer.resize();
        viewer.update(true);
      }
    };
    container.addEventListener("mousedown", mouseDown, true);
    container.addEventListener("pointerdown", down, true);
    container.addEventListener("pointerup", up, true);
    container.addEventListener("wheel", wheel, {
      capture: true,
      passive: true,
    });
    container.addEventListener("dblclick", dblClick);
    return {
      viewer,
      container,
      dispose: () => {
        stopPaints();
        observer.disconnect();
        container.removeEventListener("mousedown", mouseDown, true);
        container.removeEventListener("pointerdown", down, true);
        container.removeEventListener("pointerup", up, true);
        container.removeEventListener("wheel", wheel, true);
        container.removeEventListener("dblclick", dblClick);
        viewer.dispose();
        display.dispose();
        container.remove();
      },
    };
  };

  useEffect(
    () => () => {
      for (const prepared of views.current.values()) prepared.dispose();
      views.current.clear();
      instance.current = null;
    },
    [],
  );

  const viewTiming = useRef<{
    revision: string;
    started: number;
    clone_seconds: number;
    decode_seconds: number;
    render_seconds: number;
    cached: boolean;
  } | null>(null);

  useEffect(() => {
    const started = performance.now();
    try {
      const camera = instance.current?.getCameraLocationSettings();
      const key = sceneViewKey(props.scene);
      const retain = latest.current.retainSceneKey;
      if (generation.current !== props.scene.source_generation) {
        for (const [k, prepared] of views.current.entries()) {
          if (k === key || k === retain) continue;
          prepared.dispose();
          views.current.delete(k);
        }
        generation.current = props.scene.source_generation;
      }
      for (const prepared of views.current.values())
        prepared.container.style.display = "none";
      let prepared = views.current.get(key);
      const cached = Boolean(prepared);
      if (!prepared) prepared = createView();
      views.current.delete(key);
      views.current.set(key, prepared);
      prepared.container.style.display = "block";
      const viewer = prepared.viewer;
      instance.current = viewer;
      let cloneSeconds = 0;
      let decodeSeconds = 0;
      let renderSeconds = 0;
      if (!cached) {
        const cloneStarted = performance.now();
        const cloned = structuredClone(props.scene.shapes);
        cloneSeconds = (performance.now() - cloneStarted) / 1000;
        const decodeStarted = performance.now();
        const shapes = isInstancedFormat(cloned)
          ? decodeInstancedFormat(cloned)
          : cloned;
        decodeSeconds = (performance.now() - decodeStarted) / 1000;
        const renderStarted = performance.now();
        viewer.render(
          shapes,
          {
            ambientIntensity: 1.4,
            directIntensity: 1.2,
            metalness: 0.12,
            roughness: 0.65,
            edgeColor: 0x101819,
          },
          {
            up: "Z",
            control: "orbit",
            ortho: true,
            axes,
            grid: [grid, false, false],
            transparent: false,
          },
        );
        renderSeconds = (performance.now() - renderStarted) / 1000;
      }
      const orbit = viewer.controls?.controls;
      if (orbit && "zoomToCursor" in orbit) {
        orbit.zoomToCursor = true;
        orbit.screenSpacePanning = true;
        orbit.mouseButtons = {
          LEFT: MOUSE.ROTATE,
          MIDDLE: MOUSE.PAN,
          RIGHT: MOUSE.PAN,
        };
      }
      while (views.current.size > 4) {
        let evicted = false;
        for (const candidate of views.current.keys()) {
          if (candidate !== key && candidate !== retain) {
            views.current.get(candidate)!.dispose();
            views.current.delete(candidate);
            evicted = true;
            break;
          }
        }
        if (!evicted) break;
      }
      viewer.resizeCadView(
        host.current!.clientWidth,
        0,
        host.current!.clientHeight,
      );
      viewer.setTheme(latest.current.theme);
      // A scene.background would clear every GPU picking pass. Set the renderer
      // clear colour instead, which three-cad-viewer saves/restores during picking.
      viewer.renderer.setClearColor(
        latest.current.theme === "dark" ? "#20272d" : "#e8eeef",
        1,
      );
      viewer.setPickHandler(false);
      if (camera)
        viewer.setCameraLocationSettings(
          camera.position as [number, number, number],
          camera.quaternion as [number, number, number, number],
          camera.target as [number, number, number],
          camera.zoom,
        );
      else viewer.presetCamera("iso");
      viewTiming.current = {
        revision: props.scene.revision,
        started,
        clone_seconds: cloneSeconds,
        decode_seconds: decodeSeconds,
        render_seconds: renderSeconds,
        cached,
      };
      setReady((value) => value + 1);
    } catch (error) {
      latest.current.onError(`Viewport: ${String(error)}`);
    }
  }, [props.scene.revision]);

  useEffect(() => {
    const viewer = instance.current;
    if (!viewer || !ready) return;
    viewer.setTheme(props.theme);
    viewer.renderer.setClearColor(
      props.theme === "dark" ? "#20272d" : "#e8eeef",
      1,
    );
    viewer.update(true);
  }, [props.theme, ready]);

  useEffect(() => {
    const viewer = instance.current;
    if (!viewer || !ready) return;
    // Apply visibility in one paint. Per-component setState redraws the entire
    // model for every leaf and dominates switching time on large assemblies.
    viewer.setStates(
      Object.fromEntries(
        props.scene.components.map((c) => [
          c.id,
          props.hidden.has(c.id)
            ? [0, 0]
            : [1, edges && c.geometry === "native" ? 1 : 0],
        ]),
      ),
    );
  }, [props.hidden, edges, ready]);

  useEffect(() => {
    if (ready) instance.current?.setAxes(axes);
  }, [axes, ready]);

  useEffect(() => {
    if (ready) instance.current?.setGrids([grid, false, false]);
  }, [grid, ready]);

  useEffect(() => {
    const viewer = instance.current;
    if (!viewer || !ready) return;
    const player = props.motionPlayer;
    const originals = new Map<
      string,
      { group: Group; local: Matrix4; world: Matrix4 }
    >();
    for (const { id } of props.scene.components) {
      const group = viewer.nestedGroup.groups[id];
      if (!group) continue;
      group.updateWorldMatrix(true, false);
      originals.set(id, {
        group,
        local: group.matrix.clone(),
        world: group.matrixWorld.clone(),
      });
    }
    const draw = (values: Record<string, number>) => {
      const deltas = player
        ? transforms(player.graph, values)
        : new Map<string, Matrix4>();
      for (const [id, { group, world }] of originals) {
        const delta = deltas.get(id)?.clone() ?? new Matrix4();
        const offset = props.previewOffsets.get(id);
        if (offset) delta.multiply(new Matrix4().makeTranslation(...offset));
        const parent = group.parent?.matrixWorld ?? new Matrix4();
        const local = parent.clone().invert().multiply(delta).multiply(world);
        local.decompose(group.position, group.quaternion, group.scale);
        group.updateWorldMatrix(false, true);
      }
      viewer.update(true);
    };
    const off = player?.onFrame(draw);
    if (!player) draw({});
    return () => {
      off?.();
      for (const { group, local } of originals.values()) {
        local.decompose(group.position, group.quaternion, group.scale);
        group.updateWorldMatrix(false, true);
      }
    };
  }, [props.motionPlayer, props.previewOffsets, ready]);

  useEffect(() => {
    const viewer = instance.current;
    const guide = props.guide;
    if (!viewer || !ready || !guide) return;
    const { position, quaternion, target, zoom } = guideCamera(
      guide.guide,
      guide.step,
      viewer.getCameraLocationSettings() as CameraPose,
    );
    viewer.setCameraLocationSettings(position, quaternion, target, zoom);
    latest.current.api.current?.focus(
      guide.step?.visible ?? guide.guide.steps.at(-1)!.installed,
    );
    // Reveal newly introduced components in place. Deliberately no invented
    // insertion trajectory: these frames communicate sequence, not clearance.
    const active = new Set(guide.step?.active ?? []);
    const originals: {
      mesh: Mesh;
      original: Mesh["material"];
      copies: MeshBasicMaterial[];
      opacity: number[];
    }[] = [];
    for (const id of active) {
      viewer.nestedGroup.groups[id]?.traverse((object) => {
        const mesh = object as Mesh;
        if (!mesh.isMesh) return;
        const original = mesh.material;
        const copies = (Array.isArray(original) ? original : [original]).map(
          (m) => m.clone(),
        ) as MeshBasicMaterial[];
        originals.push({
          mesh,
          original,
          copies,
          opacity: copies.map((m) => m.opacity),
        });
        mesh.material = Array.isArray(original) ? copies : copies[0];
        copies.forEach((m) => {
          m.transparent = true;
          m.depthWrite = false;
        });
      });
    }
    let frame = 0;
    const started = performance.now();
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const draw = (now: number) => {
      const t = reduced ? 1 : Math.min(1, (now - started) / 650);
      const eased = t * t * (3 - 2 * t);
      originals.forEach(({ copies, opacity, original }) =>
        copies.forEach((m, i) => {
          m.opacity = opacity[i] * eased;
          if (t === 1) {
            const source = Array.isArray(original) ? original[i] : original;
            m.transparent = source.transparent;
            m.depthWrite = source.depthWrite;
          }
        }),
      );
      viewer.update(true);
      if (t < 1) frame = requestAnimationFrame(draw);
    };
    draw(started);
    return () => {
      cancelAnimationFrame(frame);
      originals.forEach(({ mesh, original, copies }) => {
        mesh.material = original;
        copies.forEach((m) => m.dispose());
      });
      if (viewer.ready && instance.current === viewer) viewer.update(true);
    };
  }, [props.guide, ready]);

  useEffect(() => {
    const viewer = instance.current;
    if (!viewer || !ready || props.motionActive) return;
    const overlay = new Group();
    const boxes = [
      ...props.highlights.ids.map((id) => ({
        id,
        color: props.highlights.color,
      })),
      ...props.selected.map((id, index) => ({
        id,
        color: index ? "#e3b675" : "#96e3c3",
      })),
    ];
    boxes.forEach(({ id, color }) => {
      const component = displayedScene.components.find((c) => c.id === id);
      if (!component || props.hidden.has(id)) return;
      const [lo, hi] = component.bounds;
      const box = new Box3Helper(
        new Box3(new Vector3(...lo), new Vector3(...hi)),
        color,
      );
      const materials = Array.isArray(box.material)
        ? box.material
        : [box.material];
      materials.forEach((material) => {
        material.depthTest = false;
      });
      box.renderOrder = 20;
      overlay.add(box);
    });
    for (const guide of props.connectionGuides ?? []) {
      const length = Math.max(
        3,
        Math.min(
          15,
          Math.max(...props.scene.components.flatMap((c) => c.size)) * 0.18,
        ),
      );
      const arrow = new ArrowHelper(
        new Vector3(...guide.axis).normalize(),
        new Vector3(...guide.origin),
        length,
        props.theme === "dark" ? 0xa2dec5 : 0x257451,
        length * 0.25,
        length * 0.12,
      );
      for (const material of [arrow.line.material, arrow.cone.material].flat())
        material.depthTest = false;
      arrow.renderOrder = 23;
      overlay.add(arrow);
    }
    let midpoint: Vector3 | null = null;
    const measure = props.measurement;
    if (
      measure?.points &&
      measure.revision === props.scene.revision &&
      measure.ids.every((id) => !props.hidden.has(id))
    ) {
      const points = measure.points.map((p) => new Vector3(...p));
      const line = new Line(
        new BufferGeometry().setFromPoints(points),
        new LineBasicMaterial({ color: 0xf1c789, depthTest: false }),
      );
      line.renderOrder = 21;
      overlay.add(line);
      points.forEach((point) => {
        const dot = new Mesh(
          new SphereGeometry(0.9, 12, 8),
          new MeshBasicMaterial({ color: 0xf1c789, depthTest: false }),
        );
        dot.position.copy(point);
        dot.renderOrder = 22;
        overlay.add(dot);
      });
      midpoint = points[0].clone().add(points[1]).multiplyScalar(0.5);
    }
    viewer.scene.add(overlay);
    viewer.onAfterRender = () => {
      if (!label.current || !host.current) return;
      label.current.style.display = midpoint ? "block" : "none";
      if (midpoint) {
        const point = midpoint.clone().project(viewer.camera.camera);
        label.current.style.left = `${((point.x + 1) * host.current.clientWidth) / 2}px`;
        label.current.style.top = `${((1 - point.y) * host.current.clientHeight) / 2}px`;
      }
      annotationApi.current?.update(
        viewer.camera.camera,
        host.current.clientWidth,
        host.current.clientHeight,
      );
      const labels: DOMRect[] = [];
      for (const api of agentCursorApis.current.values()) {
        api.update(
          viewer.camera.camera,
          host.current.clientWidth,
          host.current.clientHeight,
          labels,
        );
      }
    };
    // CAD mode renders on demand; adding our overlay must request a frame.
    viewer.update(true);
    return () => {
      viewer.onAfterRender = null;
      if (label.current) label.current.style.display = "none";
      overlay.removeFromParent();
      overlay.traverse((object) => {
        if (object instanceof Mesh || object instanceof Line) {
          object.geometry.dispose();
          const materials = Array.isArray(object.material)
            ? object.material
            : [object.material];
          materials.forEach((material) => material.dispose());
        }
      });
    };
  }, [
    props.selected,
    props.measurement,
    props.hidden,
    props.highlights,
    displayedScene,
    props.connectionGuides,
    props.motionActive,
    props.theme,
    ready,
  ]);

  useEffect(() => {
    const viewer = instance.current;
    const probe = props.fitProbe;
    if (!viewer || !ready || !probe) return;
    const overlay = fitOverlay(probe, viewer.nestedGroup.groups, props.hidden);
    viewer.scene.add(overlay.group);
    viewer.update(true);
    return () => {
      overlay.dispose();
      if (viewer.ready && instance.current === viewer) viewer.update(true);
    };
  }, [props.fitProbe, props.hidden, ready]);

  useEffect(() => {
    const viewer = instance.current;
    if (!viewer || !ready || !props.geometry) return;
    const overlay = spatialOverlay(props.geometry, props.hidden);
    viewer.scene.add(overlay.group);
    viewer.update(true);
    return () => {
      overlay.dispose();
      if (viewer.ready && instance.current === viewer) viewer.update(true);
    };
  }, [props.geometry, props.hidden, ready]);

  const decodedGhost = useMemo(
    () =>
      props.ghostScene ? decodeBaselineShapes(props.ghostScene.shapes) : null,
    [props.ghostScene],
  );

  useEffect(() => {
    const viewer = instance.current;
    if (
      !viewer ||
      !ready ||
      props.motionActive ||
      props.compareMode !== "ghost" ||
      !decodedGhost ||
      !props.ghostTargets?.size
    )
      return;
    const visibleTargets = new Map<string, DiffStatus>();
    for (const [id, status] of props.ghostTargets) {
      if (status === "removed" || !props.hidden.has(id)) {
        visibleTargets.set(id, status);
      }
    }
    if (!visibleTargets.size) return;
    const ghostGroup = buildGhostGroup(
      decodedGhost,
      visibleTargets,
      props.theme,
      activeThreeClipPlanes(props.clip),
      props.clip?.mode === "cutaway",
    );
    viewer.scene.add(ghostGroup);
    viewer.update(true);
    return () => {
      disposeGhostGroup(ghostGroup);
      if (viewer.ready && instance.current === viewer) viewer.update(true);
    };
  }, [
    decodedGhost,
    props.compareMode,
    props.ghostTargets,
    props.hidden,
    props.theme,
    props.clip,
    props.motionActive,
    ready,
  ]);

  useEffect(() => {
    const viewer = instance.current;
    const pulse = props.diffPulse;
    if (
      !viewer ||
      !ready ||
      !pulse ||
      pulse.revision !== props.scene.revision ||
      props.compareMode === "before" ||
      props.motionActive
    )
      return;
    const items: { id: string; color: string }[] = [
      ...pulse.added.map((id) => ({
        id,
        color: props.theme === "dark" ? "#6ee7b7" : "#15803d",
      })),
      ...pulse.modified.map((id) => ({
        id,
        color: props.theme === "dark" ? "#fbbf24" : "#d97706",
      })),
    ].slice(0, 40);
    if (!items.length) return;

    const group = new Group();
    group.name = "cadkit-diff-pulse";
    const materials: LineBasicMaterial[] = [];
    for (const { id, color } of items) {
      const component = displayedRef.current.components.find(
        (c) => c.id === id,
      );
      if (!component || latest.current.hidden.has(id)) continue;
      const [lo, hi] = component.bounds;
      const box = new Box3Helper(
        new Box3(new Vector3(...lo), new Vector3(...hi)),
        color,
      );
      const mats = (
        Array.isArray(box.material) ? box.material : [box.material]
      ) as LineBasicMaterial[];
      for (const mat of mats) {
        mat.transparent = true;
        mat.opacity = 0.85;
        mat.depthTest = false;
        materials.push(mat);
      }
      box.renderOrder = 19;
      group.add(box);
    }
    if (!materials.length) return;

    viewer.scene.add(group);
    viewer.update(true);

    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      if (timer) clearTimeout(timer);
      group.removeFromParent();
      group.traverse((object) => {
        if (object instanceof Line) {
          object.geometry.dispose();
          const mats = Array.isArray(object.material)
            ? object.material
            : [object.material];
          mats.forEach((m) => m.dispose());
        }
      });
      if (viewer.ready && instance.current === viewer) viewer.update(true);
    };

    if (reduced) {
      timer = setTimeout(cleanup, 1100);
    } else {
      const started = performance.now();
      const duration = 1800;
      const step = (now: number) => {
        if (disposed || !viewer.ready || instance.current !== viewer) {
          cleanup();
          return;
        }
        const t = Math.min(1, (now - started) / duration);
        const opacity = 0.85 * (1 - t * t);
        for (const mat of materials) mat.opacity = opacity;
        viewer.update(true);
        if (t < 1) frame = requestAnimationFrame(step);
        else cleanup();
      };
      frame = requestAnimationFrame(step);
    }
    return cleanup;
  }, [
    props.diffPulse,
    props.scene.revision,
    props.compareMode,
    props.motionActive,
    props.theme,
    ready,
  ]);

  return (
    <div className="viewport" data-testid="viewport">
      <div className="viewport-host" ref={host} />
      <div className="viewport-heading">
        <span
          className={`live-dot${props.compareMode === "before" ? " before" : ""}`}
        />{" "}
        {props.compareMode === "before" ? "BEFORE" : "ASSEMBLY VIEW"}{" "}
        <span className="viewport-separator">/</span> mm
      </div>
      {(props.previewOffsets.size > 0 || props.motionActive) && (
        <button
          className="assembly-preview-badge"
          title="Presentation only. Return to installed pose for measurements and checks."
          onClick={props.onResetPreview}
        >
          {props.motionActive ? "Motion preview" : "Assembly preview"}{" "}
          <span>↺</span>
        </button>
      )}
      {props.compareAvailable &&
        props.onCompareModeChange &&
        !props.hideAgentOverlay && (
          <div
            className="compare-bar"
            role="group"
            aria-label="Compare revisions"
            data-testid="compare-bar"
          >
            <button
              className={props.compareMode === "before" ? "active before" : ""}
              aria-pressed={props.compareMode === "before"}
              title="Before (B)"
              data-testid="compare-before"
              onClick={() =>
                props.onCompareModeChange!(
                  props.compareMode === "before" ? "off" : "before",
                )
              }
            >
              Before
            </button>
            <button
              className={
                !props.compareMode || props.compareMode === "off"
                  ? "active"
                  : ""
              }
              aria-pressed={!props.compareMode || props.compareMode === "off"}
              title="After"
              data-testid="compare-after"
              onClick={() => props.onCompareModeChange!("off")}
            >
              After
            </button>
            <button
              className={props.compareMode === "ghost" ? "active ghost" : ""}
              aria-pressed={props.compareMode === "ghost"}
              title="Ghost (G)"
              data-testid="compare-ghost"
              onClick={() =>
                props.onCompareModeChange!(
                  props.compareMode === "ghost" ? "off" : "ghost",
                )
              }
            >
              Ghost
            </button>
            {props.onToggleBaselinePin && (
              <>
                <span className="compare-divider" />
                <button
                  className={`compare-pin${props.baselinePinned ? " active" : ""}`}
                  aria-label={
                    props.baselinePinned ? "Unpin baseline" : "Pin baseline"
                  }
                  aria-pressed={Boolean(props.baselinePinned)}
                  title={
                    props.baselinePinned ? "Unpin baseline" : "Pin baseline"
                  }
                  data-testid="compare-pin"
                  onClick={props.onToggleBaselinePin}
                >
                  {props.baselinePinned ? (
                    <PinOff size={13} />
                  ) : (
                    <Pin size={13} />
                  )}
                </button>
              </>
            )}
          </div>
        )}
      <div className="view-tools" aria-label="Viewport controls">
        <select
          className="pick-mode"
          aria-label="Selection mode"
          title="Selection mode · Shift + click to pair"
          value={props.pickMode}
          onChange={(event) => props.onMode(event.target.value as PickMode)}
          disabled={
            props.previewActive ||
            !!props.sectionView ||
            props.compareMode !== "off"
          }
        >
          <option value="object">Objects</option>
          <option value="face">Faces</option>
          <option value="edge">Edges</option>
        </select>
        <span />
        <button
          title="Fit visible objects (Shift+F)"
          aria-label="Fit visible objects"
          onClick={() => {
            stopCameraAnim();
            instance.current?.centerVisibleObjects();
            instance.current?.resize();
          }}
        >
          <Focus size={17} />
        </button>
        {visibleSelected.length > 0 && (
          <button
            title="Frame selection (F)"
            aria-label="Frame selection"
            onClick={() => {
              if (instance.current) focusIds(instance.current, visibleSelected);
            }}
          >
            <LocateFixed size={17} />
          </button>
        )}
        <span />
        <button
          title="Isometric view"
          aria-label="Isometric view"
          onClick={() => instance.current?.presetCamera("iso")}
        >
          <Box size={17} />
        </button>
        <button onClick={() => instance.current?.presetCamera("front")}>
          Front
        </button>
        <button onClick={() => instance.current?.presetCamera("top")}>
          Top
        </button>
        <span />
        <button
          title="Toggle edges"
          aria-label="Toggle edges"
          aria-pressed={edges}
          onClick={() => setEdges(!edges)}
        >
          <Layers2 size={17} />
        </button>
        <button
          title="Toggle axes"
          aria-label="Toggle axes"
          aria-pressed={axes}
          onClick={() => setAxes(!axes)}
        >
          <Axis3D size={17} />
        </button>
        <button
          title="Toggle grid"
          aria-label="Toggle grid"
          aria-pressed={grid}
          onClick={() => setGrid(!grid)}
        >
          <Grid2X2 size={17} />
        </button>
        {props.clip && props.onClipChange && (
          <button
            title="3D cutaway"
            aria-label="3D cutaway"
            aria-pressed={props.clip.enabled}
            data-testid="clip-toggle"
            onClick={() => {
              const cur = props.clip!;
              if (cur.enabled) {
                props.onClipChange!({ ...cur, enabled: false });
              } else {
                const anyAxis = cur.x.enabled || cur.y.enabled || cur.z.enabled;
                props.onClipChange!(
                  anyAxis
                    ? { ...cur, enabled: true }
                    : defaultClipState(bounds, cur.mode, true),
                );
              }
            }}
          >
            <Scissors size={17} />
          </button>
        )}
        {props.motionPlayer && props.onMotionToggle && (
          <button
            title="Motion"
            aria-label="Motion"
            aria-pressed={Boolean(props.motionOpen)}
            data-testid="motion-toggle"
            onClick={props.onMotionToggle}
          >
            <Play size={16} />
          </button>
        )}
        {props.onMeasureToggle && (
          <button
            title="Measure (M)"
            aria-label="Measure"
            aria-pressed={Boolean(props.measureOpen)}
            data-testid="measure-toggle"
            onClick={props.onMeasureToggle}
          >
            <Ruler size={16} />
          </button>
        )}
        <span />
        {props.annotations.length > 0 && (
          <button
            title="Clear annotations"
            aria-label="Clear annotations"
            onClick={props.onClearAnnotations}
          >
            <Eraser size={17} />
          </button>
        )}
        <button
          title="Drag: orbit · Right/Middle/Shift-drag: pan · Scroll: zoom to cursor · Alt/Middle-click: pivot · Double-click/F: focus · M: measure · B: before · G: ghost · Shift-click: measure pair"
          aria-label="Viewport shortcuts"
        >
          <CircleHelp size={16} />
        </button>
      </div>
      {!props.hideAgentOverlay &&
        ((props.clip?.enabled && props.onClipChange) ||
          (props.measureOpen && props.onChangePair)) && (
          <div className="viewport-huds">
            {props.clip?.enabled && props.onClipChange && (
              <ClipPanel
                clip={props.clip}
                bounds={bounds}
                onChange={props.onClipChange}
                onClose={() =>
                  props.onClipChange!({ ...props.clip!, enabled: false })
                }
              />
            )}
            {props.measureOpen &&
              props.onChangePair &&
              props.onMeasureToggle && (
                <MeasureHud
                  components={props.scene.components}
                  selected={props.selected}
                  measurement={props.measurement}
                  measuring={Boolean(props.measuring)}
                  measureError={props.measureError ?? ""}
                  previewActive={Boolean(props.previewActive)}
                  onResetPreview={props.onResetPreview}
                  onChangePair={props.onChangePair}
                  onClose={props.onMeasureToggle}
                />
              )}
          </div>
        )}
      {props.motionPlayer &&
        props.motionOpen &&
        !props.hideAgentOverlay &&
        props.onMotionToggle && (
          <MotionPanel
            player={props.motionPlayer}
            onStart={props.onMotionStart ?? (() => {})}
            onClose={props.onMotionToggle}
          />
        )}
      <AnnotationOverlay
        annotations={props.annotations}
        scene={displayedScene}
        hidden={props.hidden}
        api={annotationApi}
        onLayout={() => instance.current?.update(true)}
        onEdit={props.onEditAnnotation}
        onDelete={props.onDeleteAnnotation}
        onMove={props.onMoveAnnotation}
      />
      {!props.hideAgentOverlay &&
        props.agentCursors?.map((cursor) => (
          <AgentCursorOverlay
            key={cursor.author}
            cursor={cursor}
            apis={agentCursorApis.current}
            onLayout={() => instance.current?.update(true)}
          />
        ))}
      <div ref={label} className="dimension-label">
        {props.measurement?.minimum_mm.toFixed(3)} <span>mm</span>
      </div>
      {props.geometry && (
        <SpatialPanel
          key={JSON.stringify(props.geometry.entities.map((e) => e.ref))}
          selection={props.geometry}
          onSave={props.onSaveProbe}
          close={props.onClearGeometry}
        />
      )}
      {props.fitProbe && (
        <FitPanel
          key={JSON.stringify(props.fitProbe.ids)}
          onSave={props.onSaveProbe}
          probe={props.fitProbe}
          onSample={props.onFitSample}
        />
      )}
      <div className="viewport-caption">
        ORTHOGRAPHIC <span> Z UP</span>
      </div>
      {props.sectionView && (
        <SectionView
          key={JSON.stringify([
            props.sectionView.revision,
            props.sectionView.plane,
            props.sectionView.mode,
            props.sectionView.offset_mm,
            props.sectionView.components.map((c) => c.id),
          ])}
          drawing={props.sectionView}
          annotations={props.annotations}
          onClose={props.onCloseSection}
          onPick={props.onSectionPick}
        />
      )}
    </div>
  );
}

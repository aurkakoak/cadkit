import { useEffect, useRef, useState } from "react";
import {
  AmbientLight,
  Box3,
  DirectionalLight,
  DoubleSide,
  Group,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  buildGhostGroup,
  decodeBaselineShapes,
  disposeGhostGroup,
} from "./ghost";
import type { Snapshot, Theme } from "./types";

// Reuse the viewer's instanced transport decoder. Give comparison geometry
// private materials, so rotating and overlaying trials never touches live CAD.
function model(
  scene: Snapshot,
  other: Snapshot,
  theme: Theme,
  color: string,
  ghost: boolean,
) {
  const peers = new Map(other.components.map((c) => [c.id, c]));
  const group = new Group();
  const data = decodeBaselineShapes(scene.shapes);
  for (const changed of [false, true]) {
    const items = scene.components.filter((c) => {
      const prev = peers.get(c.id);
      return (
        (!prev ||
          prev.geometry_hash !== c.geometry_hash ||
          prev.material !== c.material) === changed
      );
    });
    if (!items.length || (!changed && ghost)) continue;
    const part = buildGhostGroup(
      data,
      new Map(items.map((c) => [c.id, "modified" as const])),
      theme,
    );
    const fill = new MeshStandardMaterial({
      color: changed ? color : "#95a4b2",
      side: DoubleSide,
      roughness: 0.82,
      transparent: ghost,
      opacity: ghost ? 0.28 : 1,
      depthWrite: !ghost,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    part.traverse((obj) => {
      if (obj instanceof Mesh) {
        obj.geometry.computeVertexNormals();
        obj.material.dispose();
        obj.material = fill;
      }
      if (obj instanceof LineSegments) {
        obj.material.color.set(ghost ? color : "#263443");
        obj.material.opacity = ghost ? 0.75 : 0.5;
        obj.material.depthTest = !ghost;
      }
    });
    group.add(part);
  }
  return group;
}

export function Comparison({
  scene,
  left,
  right,
  theme,
  overlay,
}: {
  scene: Snapshot;
  left?: string;
  right: string;
  theme: Theme;
  overlay: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const pose = useRef<{ eye: Vector3; target: Vector3; zoom: number } | null>(
    null,
  );
  const [error, setError] = useState("");
  useEffect(() => {
    const container = host.current!;
    let closed = false,
      dispose = () => {};
    const load = (id?: string): Promise<Snapshot> =>
      id
        ? window.cadkit.design("proposal_scene", {
            revision: scene.revision,
            id,
          })
        : Promise.resolve(scene);
    setError("");
    void Promise.all([load(left), load(right)])
      .then(([a, b]) => {
        if (closed) return;
        const renderer = new WebGLRenderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        container.appendChild(renderer.domElement);
        const before = model(a, b, theme, "#eab368", overlay);
        const after = model(b, a, theme, "#55cdb1", false);
        const views = [new Scene(), new Scene()];
        for (const view of views) {
          const light = new DirectionalLight(0xffffff, 2.1);
          light.position.set(-2, -3, 5);
          view.add(light, new AmbientLight(0xffffff, 1.65));
        }
        views[0].add(before);
        views[overlay ? 0 : 1].add(after);
        const box = new Box3().setFromObject(before).expandByObject(after);
        const center = box.getCenter(new Vector3());
        const size = Math.max(1, box.getSize(new Vector3()).length());
        const camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, size * 12);
        camera.up.set(0, 0, 1);
        camera.position
          .copy(center)
          .add(new Vector3(1, -1, 0.8).multiplyScalar(size));
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.target.copy(center);
        if (pose.current) {
          camera.position.copy(pose.current.eye);
          camera.zoom = pose.current.zoom;
          controls.target.copy(pose.current.target);
        }
        controls.update();
        const draw = () => {
          const width = container.clientWidth,
            height = container.clientHeight;
          if (!width || !height) return;
          const w = overlay ? width : width / 2;
          const scale = (0.56 * size) / Math.min(w, height);
          camera.left = -w * scale;
          camera.right = w * scale;
          camera.top = height * scale;
          camera.bottom = -height * scale;
          camera.updateProjectionMatrix();
          renderer.setScissorTest(true);
          for (let i = 0; i < (overlay ? 1 : 2); i++) {
            renderer.setViewport(i * w, 0, w, height);
            renderer.setScissor(i * w, 0, w, height);
            renderer.render(views[i], camera);
          }
        };
        const resize = new ResizeObserver(() => {
          renderer.setSize(container.clientWidth, container.clientHeight);
          draw();
        });
        resize.observe(container);
        controls.addEventListener("change", draw);
        dispose = () => {
          pose.current = {
            eye: camera.position.clone(),
            target: controls.target.clone(),
            zoom: camera.zoom,
          };
          resize.disconnect();
          controls.dispose();
          disposeGhostGroup(before);
          disposeGhostGroup(after);
          renderer.dispose();
          renderer.forceContextLoss();
          renderer.domElement.remove();
        };
      })
      .catch((e) => {
        if (!closed) setError(String(e));
      });
    return () => {
      closed = true;
      dispose();
    };
  }, [scene, left, right, theme, overlay]);
  return (
    <div
      ref={host}
      className={"design-canvas" + (overlay ? " overlay" : "")}
      aria-label="Linked 3D comparison"
    >
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

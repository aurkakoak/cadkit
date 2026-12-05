import { Matrix4, Quaternion, Vector3 } from "three";
import type {
  AssemblyGuide,
  CameraPose,
  Component,
  FastenerSpec,
  GuideStep,
  Vector,
} from "./types";

export interface GuidePresentation {
  guide: AssemblyGuide;
  step: GuideStep | null;
  replay: number;
}

export function guideHidden(
  components: Component[],
  guide: AssemblyGuide,
  step: GuideStep | null,
) {
  const visible = new Set(step?.visible ?? guide.steps.at(-1)!.installed);
  return new Set(components.filter((c) => !visible.has(c.id)).map((c) => c.id));
}

export function hardwareLabel(spec: FastenerSpec) {
  return `${spec.size}${spec.length_mm == null ? "" : ` × ${spec.length_mm} mm`} · ${spec.kind.replaceAll("_", " ")} · ${spec.standard}`;
}

// Standard views follow the guide's installed assembly frame, including nested
// copies placed by a parent assembly. Playback never changes native placement.
export function guideCamera(
  guide: AssemblyGuide,
  step: GuideStep | null,
  pose: CameraPose,
): CameraPose {
  const views: Record<string, Vector> = {
    iso: [1, -1, 1],
    front: [0, -1, 0],
    rear: [0, 1, 0],
    left: [-1, 0, 0],
    right: [1, 0, 0],
    top: [0, 0, 1],
    bottom: [0, 0, -1],
  };
  const x = new Vector3(...guide.frame.x),
    z = new Vector3(...guide.frame.z);
  const y = z.clone().cross(x);
  const basis = new Matrix4().makeBasis(x, y, z);
  const view = step?.view ?? "iso";
  const direction = new Vector3(...views[view]).transformDirection(basis);
  const up = (view === "top" || view === "bottom" ? y : z).clone();
  const target = new Vector3(...pose.target);
  const distance = Math.max(
    1,
    new Vector3(...pose.position).distanceTo(target),
  );
  const position = target.clone().addScaledVector(direction, distance);
  const quaternion = new Quaternion().setFromRotationMatrix(
    new Matrix4().lookAt(position, target, up),
  );
  return {
    ...pose,
    position: position.toArray(),
    quaternion: quaternion.toArray(),
  };
}

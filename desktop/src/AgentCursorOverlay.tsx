import { useLayoutEffect, useRef } from "react";
import { Vector3, type Camera } from "three";
import type { AgentCursorState } from "./types";

export interface AgentCursorOverlayApi {
  update(
    camera: Camera,
    width: number,
    height: number,
    labels: DOMRect[],
  ): void;
}

interface Props {
  cursor: AgentCursorState;
  apis: Map<string, AgentCursorOverlayApi>;
  onLayout: () => void;
}

const MARGIN_X = 20;
const MARGIN_TOP = 54;
const MARGIN_BOTTOM = 24;

export function AgentCursorOverlay(props: Props) {
  const nodeRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const arrowRef = useRef<SVGSVGElement>(null);
  const stateRef = useRef<{
    current: [number, number] | null;
    target: [number, number] | null;
    offscreen: boolean;
    angleDeg: number;
    width: number;
    height: number;
    raf: number;
    lastTime: number;
    labelOffset: number;
  }>({
    current: null,
    target: null,
    offscreen: false,
    angleDeg: 0,
    width: 0,
    height: 0,
    raf: 0,
    lastTime: 0,
    labelOffset: 0,
  });

  const applyTransform = () => {
    const el = nodeRef.current;
    const st = stateRef.current;
    if (!el || !st.current) return;
    const [x, y] = st.current;
    el.style.display = "";
    el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    el.dataset.offscreen = st.offscreen ? "true" : "false";
    if (arrowRef.current && st.offscreen) {
      arrowRef.current.style.transform = `translate(-50%, -50%) rotate(${st.angleDeg.toFixed(1)}deg)`;
    } else if (arrowRef.current) {
      arrowRef.current.style.transform = "";
    }
    const pill = pillRef.current;
    if (pill) {
      const pw = pill.offsetWidth || 160;
      const flipLeft = x + 16 + pw > st.width - 12;

      const dx = flipLeft ? -(pw + 12) : 14;
      const dy = st.labelOffset;
      pill.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    }
  };

  useLayoutEffect(() => {
    const st = stateRef.current;
    const stopLoop = () => {
      if (st.raf) {
        cancelAnimationFrame(st.raf);
        st.raf = 0;
      }
    };
    const reducedMotion = () =>
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const tick = (now: number) => {
      st.raf = 0;
      if (!st.target || !st.current) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - st.lastTime) / 1000));
      st.lastTime = now;
      const dx = st.target[0] - st.current[0];
      const dy = st.target[1] - st.current[1];
      if (Math.abs(dx) + Math.abs(dy) <= 0.4 || reducedMotion()) {
        st.current = [st.target[0], st.target[1]];
        applyTransform();
        return;
      }
      const k = 1 - Math.exp(-dt * 14);
      st.current = [st.current[0] + dx * k, st.current[1] + dy * k];
      applyTransform();
      st.raf = requestAnimationFrame(tick);
    };

    props.apis.set(props.cursor.author, {
      update(camera, width, height, labels) {
        const el = nodeRef.current;
        if (!el || width <= 0 || height <= 0) {
          stopLoop();
          if (el) el.style.display = "none";
          return;
        }
        const projected = new Vector3(...props.cursor.anchor).project(camera);
        let px = ((projected.x + 1) * width) / 2;
        let py = ((1 - projected.y) * height) / 2;
        const behind = projected.z > 1 || projected.z < -1;
        if (behind) {
          px = width - px;
          py = height - py;
        }
        const cx = Math.max(MARGIN_X, Math.min(width - MARGIN_X, px));
        const cy = Math.max(MARGIN_TOP, Math.min(height - MARGIN_BOTTOM, py));
        const offscreen = behind || px !== cx || py !== cy;
        st.width = width;
        st.height = height;
        st.offscreen = offscreen;
        st.angleDeg = offscreen
          ? (Math.atan2(py - cy, px - cx) * 180) / Math.PI
          : 0;
        // Stack nearby labels without moving their pointers off the geometry.
        const pw = pillRef.current?.offsetWidth || 160;
        const x = cx + (cx + 16 + pw > width - 12 ? -(pw + 12) : 14);
        let offset = 16;
        for (let row = 0; row <= labels.length; row++) {
          const below = 16 + row * 26;
          const above = -32 - row * 26;
          offset = cy + below + 22 <= height - 12 ? below : above;
          if (cy + offset < MARGIN_TOP) break;
          if (
            !labels.some(
              (r) =>
                x < r.right &&
                x + pw > r.left &&
                cy + offset < r.bottom &&
                cy + offset + 22 > r.top,
            )
          )
            break;
        }
        labels.push(new DOMRect(x, cy + offset, pw, 22));
        st.labelOffset = offset;
        st.target = [cx, cy];
        if (!st.current || reducedMotion()) {
          st.current = [cx, cy];
          applyTransform();
          return;
        }
        applyTransform();
        if (!st.raf) {
          st.lastTime = performance.now();
          st.raf = requestAnimationFrame(tick);
        }
      },
    });
    props.onLayout();
    return () => {
      stopLoop();
      props.apis.delete(props.cursor.author);
    };
  }, [props.cursor, props.apis]);

  return (
    <div
      className="agent-cursor-layer"
      aria-hidden="true"
      data-testid="agent-cursor"
      data-agent={props.cursor.author}
      data-agent-color={props.cursor.colorIndex}
    >
      <div
        ref={nodeRef}
        className={`agent-cursor${props.cursor.active ? " active" : ""}`}
        style={{ display: "none" }}
      >
        <svg
          ref={arrowRef}
          className="agent-cursor-pointer"
          width="18"
          height="22"
          viewBox="0 0 18 22"
        >
          <path
            className="agent-cursor-arrow"
            d="M 1.5 1.5 L 1.5 17.5 L 5.8 13.6 L 9.2 20.3 L 11.7 19.1 L 8.3 12.4 L 13.8 12.4 Z"
          />
          <path
            className="agent-cursor-edge-chevron"
            d="M 4 5 L 14 11 L 4 17 L 7 11 Z"
          />
        </svg>
        <div ref={pillRef} className="agent-cursor-pill">
          <span className="agent-cursor-dot" />
          <span className="agent-cursor-who">{props.cursor.author}</span>
          {props.cursor.label && (
            <>
              <span className="agent-cursor-sep">·</span>
              <span className="agent-cursor-label">{props.cursor.label}</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

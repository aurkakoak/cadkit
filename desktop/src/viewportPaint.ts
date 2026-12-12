import type { Viewer } from "three-cad-viewer";

// Viewer setters synchronously paint the entire assembly. Keep their state
// changes synchronous, but paint once at the end of this turn. A microtask
// still runs before the next input event, animation frame or MCP capture.
export function batchPaints(viewer: Viewer, onError: (error: string) => void) {
  const paint = viewer.update.bind(viewer);
  let queued = false;
  let marker = false;
  let notify = false;
  let disposed = false;
  viewer.update = (updateMarker, send = true) => {
    if (!viewer.ready || disposed) return;
    marker ||= updateMarker;
    notify ||= send;
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      const drawMarker = marker;
      const sendChanges = notify;
      queued = marker = notify = false;
      if (disposed || !viewer.ready) return;
      try {
        paint(drawMarker, sendChanges);
      } catch (error) {
        onError(`Viewport: ${String(error)}`);
      }
    });
  };
  return () => {
    disposed = true;
  };
}

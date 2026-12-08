import { Component, Suspense, lazy, useSyncExternalStore, type ReactNode } from "react";
import { Board } from "./Board";
import type { Board3DProps } from "./Board3D";

// three.js loads on its own, after the page: the flat board shows until it is ready
const Board3D = lazy(() => import("./Board3D"));

const KEY = "quarry.view.v1";
type View = "3d" | "flat";
const listeners = new Set<() => void>();

function canDraw3D(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}
const WEBGL = typeof document !== "undefined" && canDraw3D();

function getView(): View {
  return WEBGL && localStorage.getItem(KEY) !== "flat" ? "3d" : "flat";
}

export function useView(): [View, () => void] {
  const view = useSyncExternalStore((f) => (listeners.add(f), () => listeners.delete(f)), getView);
  const toggle = () => {
    localStorage.setItem(KEY, view === "3d" ? "flat" : "3d");
    listeners.forEach((f) => f());
  };
  return [view, toggle];
}

/** "3D | Flat": the player's choice, kept in this browser. Hidden where WebGL isn't available. */
export function ViewToggle() {
  const [view, toggle] = useView();
  if (!WEBGL) return null;
  return (
    <div className="view-toggle" role="group" aria-label="Board view">
      <button
        className={view === "3d" ? "on" : ""}
        onClick={view === "3d" ? undefined : toggle}
        aria-pressed={view === "3d"}
      >
        3D
      </button>
      <button
        className={view === "flat" ? "on" : ""}
        onClick={view === "flat" ? undefined : toggle}
        aria-pressed={view === "flat"}
      >
        Flat
      </button>
    </div>
  );
}

/** If the 3D board ever fails, fall back to the flat one rather than a blank space. */
class Fallback extends Component<{ flat: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.flat : this.props.children;
  }
}

/** The board in the player's chosen view: the 3D heath, or the flat map. */
export function BoardView(p: Board3DProps) {
  const [view] = useView();
  const flat = <Board {...p} />;
  if (view === "flat") return flat;
  return (
    <Fallback flat={flat}>
      <Suspense fallback={flat}>
        <Board3D {...p} />
      </Suspense>
    </Fallback>
  );
}

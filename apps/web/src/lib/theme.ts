import { useSyncExternalStore } from "react";

/** Day on the heath, or night: the player's choice, kept in this browser. */
export type Theme = "day" | "night";
const KEY = "quarry.theme.v1";
const listeners = new Set<() => void>();

function read(): Theme {
  try {
    return localStorage.getItem(KEY) === "night" ? "night" : "day";
  } catch {
    return "day";
  }
}

/** Put the saved theme on <html> before the first paint. */
export function applyTheme(t: Theme = read()) {
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "night" ? "#0b1830" : "#4fb0ff");
}

let current: Theme = typeof localStorage === "undefined" ? "day" : read();

export function useTheme(): [Theme, () => void] {
  const t = useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => current,
  );
  const toggle = () => {
    const next = t === "day" ? "night" : "day";
    current = next;
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // private mode: the switch lasts for this visit
    }
    applyTheme(next);
    listeners.forEach((f) => f());
  };
  return [t, toggle];
}

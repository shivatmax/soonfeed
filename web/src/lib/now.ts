import { useSyncExternalStore } from "react";

/** One clock for the whole app, ticking every 15 s and at once when the tab wakes up. */
let now = Date.now();
const listeners = new Set<() => void>();
const tick = () => { now = Date.now(); listeners.forEach((l) => l()); };
if (typeof window !== "undefined") {
  setInterval(tick, 15_000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
}
export const useNow = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => now);

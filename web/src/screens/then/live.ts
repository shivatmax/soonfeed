/** What the scrubber and the page share. The moment moves here every frame; the address follows, throttled. */
import { useSyncExternalStore } from "react";

export type Device = "desktop" | "phone";
export type Look = "light" | "dark";
export interface View { device: Device | null; look: Look | null }
let state: { at: number | null; drafts: boolean; view: View } = { at: null, drafts: false, view: { device: null, look: null } };
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const set = (next: Partial<typeof state>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };

/** The moment being dragged to, or null when the address is up to date. */
export const useLiveAt = () => useSyncExternalStore(subscribe, () => state.at);
export const getLiveAt = () => state.at;
export const setLiveAt = (at: number | null) => { if (at !== state.at) set({ at }); };
export const useDrafts = () => useSyncExternalStore(subscribe, () => state.drafts);
export const setDrafts = (drafts: boolean) => set({ drafts });
/** How the previews are drawn; Null until one is picked: see size.tsx. */
export const useView = () => useSyncExternalStore(subscribe, () => state.view);
export const setView = (next: Partial<View>) => set({ view: { ...state.view, ...next } });

/** At once, then at most once per `gap`, always ending on the last value. Safari refuses more than 100 address changes in 30 s. */
export function throttle<T>(fn: (v: T) => void, gap: number) {
  let timer: ReturnType<typeof setTimeout> | undefined, waiting: { v: T } | null = null;
  const open = () => { timer = undefined; if (waiting) { const { v } = waiting; waiting = null; send(v); } };
  const send = (v: T) => { timer = setTimeout(open, gap); fn(v); };
  return {
    run: (v: T) => { if (timer === undefined) send(v); else waiting = { v }; },
    cancel: () => { clearTimeout(timer); timer = undefined; waiting = null; },
  };
}

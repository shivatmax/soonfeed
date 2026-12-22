import { useSyncExternalStore } from "react";

/** Follows a CSS media query, e.g. useMedia("(max-width: 699px)") for the phone layout. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore((l) => { const m = window.matchMedia?.(query); m?.addEventListener("change", l); return () => m?.removeEventListener("change", l); }, () => window.matchMedia?.(query).matches ?? false);
}

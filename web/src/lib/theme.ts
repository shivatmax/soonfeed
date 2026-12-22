import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";
const KEY = "soonfeed.theme", listeners = new Set<() => void>();
const read = (): Theme => {
  const saved = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
  return saved === "light" || saved === "dark" ? saved : window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
};
const paint = () => { document.documentElement.dataset.theme = read(); listeners.forEach((l) => l()); };
/** Follow the computer until someone chooses; then keep the choice. */
export function startTheme() { paint(); window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener("change", paint); }
export function applyTheme(t: Theme) { localStorage.setItem(KEY, t); paint(); }
export const useTheme = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, read);

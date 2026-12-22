import { modernZone } from "@/lib/time";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, projectPath } from "@/lib/api";
import { keys, useSlug } from "@/lib/data";
import type { LinkedInProfile, Project, XProfile } from "@/lib/types";

export type Changes = Partial<Pick<Project, "name" | "about" | "tz" | "color" | "never_say" | "topics">> & { profiles?: { linkedin?: Partial<LinkedInProfile>; x?: Partial<XProfile> } };

export function useSaveProject() {
  const slug = useSlug(), qc = useQueryClient();
  return async (changes: Changes) => {
    const saved = await api<Project>(projectPath(slug), { method: "PATCH", json: changes });
    qc.setQueryData(keys.project(slug), saved);
    void qc.invalidateQueries({ queryKey: keys.projects });
    return saved;
  };
}

/** What a form says about itself, beside its save button. */
export const savedWords = (dirty: boolean, busy: boolean) => (busy ? "Saving" : dirty ? "Not saved yet" : "All saved");

/** A form's own copy of server values. When those change, only the fields nobody touched here since (or since they were sent) follow. */
export function useDraft<T extends object>(server: T) {
  const key = JSON.stringify(server);
  const [state, set] = useState({ key, server, seen: server, draft: server });
  let held = state;
  if (state.key !== key) {
    const draft = { ...server };
    for (const k in draft) if (state.draft[k] !== state.seen[k]) draft[k] = state.draft[k];
    set(held = { key, server, seen: server, draft });
  }
  const { draft } = held;
  return {
    draft, dirty: JSON.stringify(draft) !== key,
    patch: (p: Partial<T>) => set((h) => ({ ...h, draft: { ...h.draft, ...p } })),
    /** Runs a save of what is on screen now. */
    sending: async <R,>(save: () => Promise<R>): Promise<R> => {
      set((h) => ({ ...h, seen: draft }));
      try { return await save(); } catch (e) { set((h) => ({ ...h, seen: h.server })); throw e; }
    },
  };
}

export const zones = (): string[] => {
  const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return [...new Set(["UTC", ...all.map(modernZone)])];
};
/** A real zone, written as the server expects it. The browser's list is not complete, so ask the clock itself. */
export const isZone = (z: string) => {
  if (!/^(UTC|[A-Z][\w+-]*(\/[A-Z][\w+-]*)+)$/.test(z)) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: z }); return true; } catch { return false; }
};
/** Words one per line or separated by commas, without repeats. */
export const words = (s: string) => [...new Set(s.split(/[\n,]/).map((w) => w.trim()).filter(Boolean))];
/** The largest centred square of a picture. */
export const squareOf = (width: number, height: number) => {
  const side = Math.min(width, height);
  return { x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), side };
};

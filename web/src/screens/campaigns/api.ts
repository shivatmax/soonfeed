/** Campaign and template requests that only this screen makes. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { api, projectPath } from "@/lib/api";
import { keys, useSlug } from "@/lib/data";
import type { Platform, Post, Role, Sequence } from "@/lib/types";

export interface Step { day: number; time: string; platform: Platform; role: string; brief: string; parts: { role: Role; text: string; delay_min: number }[] }
export interface Template { id: string; source: "starter" | "project"; name: string; about: string; anchor: string; steps: Step[] }
export interface Templates { templates: Template[]; broken: { id: string; error: string }[] }

export function useTemplates() {
  const s = useSlug();
  return useQuery({ queryKey: ["p", s, "templates"], queryFn: () => api<Templates>(projectPath(s, "/templates")), retry: false });
}

export function useCampaignActions() {
  const qc = useQueryClient(), slug = useSlug();
  return useMemo(() => {
    const path = (p: string) => projectPath(slug, `/sequences${p}`);
    const sequences = () => qc.invalidateQueries({ queryKey: keys.sequences(slug) });
    const posts = () => qc.invalidateQueries({ queryKey: keys.posts(slug) });
    const put = (s: Sequence) => qc.setQueryData<Sequence[]>(keys.sequences(slug), (all) => (all ? [s, ...all.filter((x) => x.id !== s.id)].sort((a, b) => b.id - a.id) : all));
    return {
      create: async (name: string) => { const s = await api<Sequence>(path(""), { json: { name } }); put(s); void sequences(); return s; },
      fromTemplate: async (body: { template: string; name: string; anchor_date: string; times: Partial<Record<Platform, string>> }) => {
        const made = await api<{ sequence: Sequence; posts: Post[] }>(path("/from-template"), { json: body });
        put(made.sequence);
        qc.setQueryData<Post[]>(keys.posts(slug), (all) => (all ? [...all, ...made.posts] : all));
        void sequences(); void posts();
        return made.sequence;
      },
      change: async (id: number, changes: { name?: string; notes?: string }) => { const s = await api<Sequence>(path(`/${id}`), { method: "PATCH", json: changes }); put(s); return s; },
      remove: async (id: number) => {
        await api<void>(path(`/${id}`), { method: "DELETE" });
        qc.setQueryData<Sequence[]>(keys.sequences(slug), (all) => all?.filter((s) => s.id !== id));
        await posts();
      },
      restore: async (id: number) => { await api(path(`/${id}/restore`), { method: "POST" }); await Promise.all([sequences(), posts()]); },
      saveAsTemplate: async (id: number, name: string) => {
        const t = await api<Template & { left_out: number }>(path(`/${id}/save-as-template`), { json: { name } });
        void qc.invalidateQueries({ queryKey: ["p", slug, "templates"] });
        return t;
      },
    };
  }, [qc, slug]);
}

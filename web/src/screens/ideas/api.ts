/** What the Ideas screen and the engine settings read and change. Shapes match routes/ideas.py and routes/engine.py. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { api, projectPath } from "@/lib/api";
import { keys, useSlug } from "@/lib/data";

export interface Source {
  id: number; kind: string; site: string; url: string; title: string; author: string; excerpt: string; published_at: string | null;
  score: number | null; comments: number | null; topic: string; saved: boolean; dismissed: boolean; rank: number; why: string; talk: string;
}
export interface Idea { id: number; title: string; body: string; status: "new" | "used" | "dropped"; source_id: number | null; created: string; source: { id: number; title: string; url: string; site: string } | null }
export interface Feed { url: string; title: string }
export interface EngineChoice { engine: "" | "claude" | "codex" | "openai-compatible"; model: string; base_url: string; key_env: string; keychain: boolean }
export interface EngineStatus { config: EngineChoice; ready: boolean; reason: string; key_found: boolean; file: string }
export interface Found { id: string; name: string; engine: EngineChoice["engine"]; found: boolean; base_url: string; models: string[] }
export interface Question { key: string; question: string }
export interface Rule { key: string; rule: string; posts: { id: number; title: string }[] }
export interface Written { id: number; platform: "linkedin" | "x"; label: string; angle: string; passed: boolean; recommended: boolean }

/** A suggested idea keeps its "Why now:" in the notes. The card shows the two apart. */
export function splitWhy(body: string): { notes: string; why: string } {
  const [notes = "", ...why] = body.split(/(?:^|\n)Why now: /);
  return { notes: notes.trim(), why: why.join(" ").trim() };
}

export function useIdeas() { const s = useSlug(); return useQuery({ queryKey: ["p", s, "ideas"], queryFn: () => api<Idea[]>(projectPath(s, "/ideas")) }); }
export function useSources(q: string, saved: boolean) {
  const s = useSlug();
  return useQuery({ queryKey: ["p", s, "sources", q, saved], placeholderData: (old: Source[] | undefined) => old, queryFn: ({ signal }) => api<Source[]>(projectPath(s, `/sources?${new URLSearchParams({ q, saved: String(saved) })}`), { signal }) });
}
export function useFeeds() { const s = useSlug(); return useQuery({ queryKey: ["p", s, "feeds"], queryFn: () => api<Feed[]>(projectPath(s, "/feeds")) }); }
export function useEngine() { const s = useSlug(); return useQuery({ queryKey: ["p", s, "engine"], queryFn: () => api<EngineStatus>(projectPath(s, "/engine")) }); }

export function useQuestions(ideaId: number) { const s = useSlug(); return useQuery({ queryKey: ["p", s, "questions", ideaId], queryFn: () => api<Question[]>(projectPath(s, `/questions?idea_id=${ideaId}`)) }); }
export function useSuggestion() { const s = useSlug(); return useQuery({ queryKey: ["p", s, "suggestion"], queryFn: () => api<Rule | null>(projectPath(s, "/voice/suggestion")) }); }
export function useVoiceActions() {
  const s = useSlug(), qc = useQueryClient();
  return useMemo(() => ({
    decide: async (key: string, accept: boolean) => {
      try { await api(projectPath(s, "/voice/suggestion"), { json: { key, accept } }); }
      finally { await qc.invalidateQueries({ queryKey: ["p", s, "suggestion"] }); await qc.invalidateQueries({ queryKey: keys.memory(s) }); }
    },
    gold: async (posts: { platform: string; text: string }[]) => { await api(projectPath(s, "/gold"), { json: { posts } }); await qc.invalidateQueries({ queryKey: keys.memory(s) }); },
    story: (idea_id: number, answers: { question: string; answer: string }[]) => api(projectPath(s, "/stories"), { json: { idea_id, answers } }),
  }), [s, qc]);
}

export function useIdeaActions() {
  const s = useSlug(), qc = useQueryClient();
  return useMemo(() => {
    const again = (what: string) => qc.invalidateQueries({ queryKey: ["p", s, what] });
    const change = async <T,>(what: string, path: string, method: string, json?: unknown) => {
      const out = await api<T>(projectPath(s, path), { method, json });
      await again(what);
      return out;
    };
    return {
      add: (title: string, body = "", source_id: number | null = null) => change<Idea>("ideas", "/ideas", "POST", { title, body, source_id }),
      edit: (id: number, c: Partial<Pick<Idea, "title" | "body" | "status">>) => change<Idea>("ideas", `/ideas/${id}`, "PATCH", c),
      mark: (id: number, c: { saved?: boolean; dismissed?: boolean }) => change<Source>("sources", `/sources/${id}`, "PATCH", c),
      link: (url: string) => change<Source>("sources", "/sources/link", "POST", { url }),
      follow: async (url: string) => { await change<Feed[]>("feeds", "/feeds", "POST", { url }); await again("sources"); },
      unfollow: (url: string) => change<Feed[]>("feeds", `/feeds?${new URLSearchParams({ url })}`, "DELETE"),
      topics: async (topics: string[]) => { await api(projectPath(s), { method: "PATCH", json: { topics } }); await qc.invalidateQueries({ queryKey: keys.project(s) }); await again("sources"); },
      refresh: (what: "ideas" | "sources" | "posts") => again(what),
    };
  }, [s, qc]);
}

/** Server data for the open project. Reads are cached; every change to a post runs one at a time per post. */
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useParams } from "react-router";
import { ApiError, api, projectPath } from "./api";
import { wallToMs } from "./time";
import type { Asset, MemoryFile, Part, PartInput, Platform, Post, PostChanges, Project, ProjectRow, Revision, Sequence } from "./types";

export function useSlug(): string {
  const { slug } = useParams();
  if (!slug) throw new Error("useSlug needs a page inside a project");
  return slug;
}
export const keys = {
  projects: ["projects"] as const,
  project: (s: string) => ["p", s, "project"] as const,
  posts: (s: string) => ["p", s, "posts"] as const,
  revisions: (s: string, id: number) => ["p", s, "revisions", id] as const,
  sequences: (s: string) => ["p", s, "sequences"] as const,
  assets: (s: string) => ["p", s, "assets"] as const,
  memory: (s: string) => ["p", s, "memory"] as const,
};

export const useProjects = () => useQuery({ queryKey: keys.projects, queryFn: () => api<ProjectRow[]>("/projects") });
export function useProject() { const s = useSlug(); return useQuery({ queryKey: keys.project(s), queryFn: () => api<Project>(projectPath(s)) }); }
export function usePosts() { const s = useSlug(); return useQuery({ queryKey: keys.posts(s), queryFn: () => api<Post[]>(projectPath(s, "/posts")), refetchInterval: 60_000 }); }
export function useSequences() { const s = useSlug(); return useQuery({ queryKey: keys.sequences(s), queryFn: () => api<Sequence[]>(projectPath(s, "/sequences")) }); }
export function useAssets(q = "", kind = "") {
  const s = useSlug();
  return useQuery({ queryKey: [...keys.assets(s), q, kind], queryFn: ({ signal }) => api<Asset[]>(projectPath(s, `/assets?${new URLSearchParams({ q, kind })}`), { signal }) });
}
export function useMemoryFiles() { const s = useSlug(); return useQuery({ queryKey: keys.memory(s), queryFn: () => api<MemoryFile[]>(projectPath(s, "/memory")) }); }
export function useRevisions(id: number) { const s = useSlug(); return useQuery({ queryKey: keys.revisions(s, id), queryFn: () => api<Revision[]>(projectPath(s, `/posts/${id}/revisions`)) }); }

/** Parts as the server takes them back. */
export const toInput = (parts: Part[]): PartInput[] =>
  parts.map((p) => ({ role: p.role, text: p.text, delay_min: p.delay_min, media: p.media.map(({ asset_id, alt_text, poster_asset_id }) => ({ asset_id, alt_text, poster_asset_id })) }));

/** When a post is (or was) out, in ms: its real time if posted, else its planned one. */
export const postMs = (p: Post): number | null => (p.published_at ? Date.parse(p.published_at) : p.scheduled_at ? Date.parse(p.scheduled_at) : null);

const queues = new Map<string, Promise<unknown>>();
/** Run after whatever is already running for these posts, so versions never race. */
function inOrder<T>(at: string[], job: () => Promise<T>): Promise<T> {
  const next = Promise.all(at.map((key) => queues.get(key))).then(job); // what is kept there never fails
  const settled = next.catch(() => {});
  for (const key of at) queues.set(key, settled);
  void settled.then(() => { for (const key of at) if (queues.get(key) === settled) queues.delete(key); });
  return next;
}

/** Posts shown at a new time before the server has said yes: the last copy it did confirm, and which move is newest. */
const moving = new Map<string, { real: Post; newest: symbol }>();

export type PostActions = ReturnType<typeof postActions>;
export function postActions(qc: QueryClient, slug: string) {
  const key = keys.posts(slug);
  const cached = (id: number) => qc.getQueryData<Post[]>(key)?.find((p) => p.id === id);
  const put = (post: Post) => qc.setQueryData<Post[]>(key, (all) => (all ? (all.some((p) => p.id === post.id) ? all.map((p) => (p.id === post.id ? post : p)) : [...all, post]) : all));
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const latest = async (id: number) => cached(id) ?? api<Post>(projectPath(slug, `/posts/${id}`));

  /** One request about several posts, each named with the version this tab knows. */
  const together = (ids: number[], path: string, body: (read: (id: number) => Promise<{ id: number; version: number }>) => Promise<object>) =>
    inOrder(ids.map((id) => `${slug}/${id}`), async () => {
      const json = await body(async (id) => ({ id, version: (await latest(id)).version }));
      try {
        const changed = await api<Post[]>(projectPath(slug, path), { json });
        changed.forEach(put);
        return changed;
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) await refresh();
        if (e instanceof ApiError && e.status === 405) throw new ApiError(405, "This needs the newest Soonfeed. Restart it and try again."); // an older server is still running
        throw e;
      }
    });

  const act = (id: number, path: string, body: object = {}, method = "POST", onlyIf?: (current: Post) => boolean) =>
    inOrder([`${slug}/${id}`], async () => {
      const cur = await latest(id);
      if (onlyIf && !onlyIf(cur)) throw new ApiError(409, "This post changed somewhere else.");
      try {
        const post = await api<Post>(projectPath(slug, `/posts/${id}${path}`), { method, json: { version: cur.version, ...body } });
        put(post);
        void qc.invalidateQueries({ queryKey: keys.revisions(slug, id) });
        return post;
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) await refresh(); // someone changed it elsewhere: show the truth
        throw e;
      }
    });

  return {
    create: async (platform: Platform, more: object = {}) => { const p = await api<Post>(projectPath(slug, "/posts"), { json: { platform, ...more } }); put(p); return p; },
    /** Saves changes. A move shows at once and snaps back if the server refuses it.
        `onlyIf` looks at the copy about to be replaced, when this save's turn comes; false refuses with a 409.
        `editor` names the open Write tab: its autosaves share one entry in Versions. */
    update: async (id: number, changes: PostChanges, onlyIf?: (current: Post) => boolean, editor?: string) => {
      const before = cached(id), at = `${slug}/${id}`, me = Symbol();
      if (before && ("local_date" in changes || "local_time" in changes)) {
        const d = changes.local_date !== undefined ? changes.local_date : before.local_date;
        const t = changes.local_time !== undefined ? changes.local_time : before.local_time;
        const ms = d && t ? wallToMs(d, t, changes.tz ?? before.tz) : null;
        const earlier = moving.get(at)?.real;
        moving.set(at, { real: earlier?.version === before.version ? earlier : before, newest: me });
        put({ ...before, local_date: d, local_time: t, scheduled_at: ms === null ? null : new Date(ms).toISOString() });
      }
      try { return await act(id, "", { changes, editor }, "PATCH", onlyIf); }
      catch (e) {
        const mine = moving.get(at);
        if (mine?.newest === me && cached(id)?.version === mine.real.version) put(mine.real);
        if (before) await refresh();
        throw e;
      } finally { if (moving.get(at)?.newest === me) moving.delete(at); }
    },
    approve: (id: number, onlyIf?: (current: Post) => boolean) => act(id, "/approve", {}, "POST", onlyIf),
    unapprove: (id: number) => act(id, "/unapprove"),
    handOver: (id: number) => act(id, "/hand-over"),
    published: (id: number, url: string, published_at?: string) => act(id, "/published", { url, published_at: published_at ?? null }),
    pick: async (id: number) => { const p = await act(id, "/pick"); await refresh(); return p; },
    /** Puts these posts on a day as its plan, each at the shared time or its own. What they replace stays there as options. All of it happens, or none. */
    choose: (chosen: number[], local_date: string, local_time: string, replace: number[] = [], own: Record<number, string> = {}) =>
      together([...chosen, ...replace], "/posts/choose", async (read) => ({
        chosen: await Promise.all(chosen.map(async (id) => ({ ...(await read(id)), ...(own[id] ? { local_time: own[id] } : {}) }))), local_date, local_time, replace: await Promise.all(replace.map(read)),
      })),
    /** Changes several posts at once, in this order: all of them, or none. */
    updateAll: (list: [number, PostChanges][]) =>
      together(list.map(([id]) => id), "/posts/changes", async (read) => ({ posts: await Promise.all(list.map(async ([id, changes]) => ({ ...(await read(id)), changes }))) })),
    restoreRevision: (id: number, revision: number) => act(id, `/revisions/${revision}/restore`),
    duplicate: async (id: number) => { const p = await api<Post>(projectPath(slug, `/posts/${id}/duplicate`), { method: "POST" }); put(p); return p; },
    remove: async (id: number) => { await api<void>(projectPath(slug, `/posts/${id}`), { method: "DELETE" }); qc.setQueryData<Post[]>(key, (all) => all?.filter((p) => p.id !== id)); },
    restore: async (id: number) => { const p = await api<Post>(projectPath(slug, `/posts/${id}/restore`), { method: "POST" }); put(p); return p; },
    /** Moves a campaign's posts (this one and later, or all) by whole days. `only`: just these, to undo a move. */
    shift: async (sequenceId: number, days: number, fromPostId?: number, only?: number[]) => {
      const moved = await api<Post[]>(projectPath(slug, `/sequences/${sequenceId}/shift`), { json: { days, from_post_id: fromPostId ?? null, ...(only ? { only } : {}) } });
      moved.forEach(put);
      return moved;
    },
    refresh,
  };
}
export function usePostActions(): PostActions {
  const qc = useQueryClient(), slug = useSlug();
  return useMemo(() => postActions(qc, slug), [qc, slug]);
}

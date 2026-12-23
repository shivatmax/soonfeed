import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { api, ApiError, projectPath } from "./api";
import { useSlug } from "./data";

/** Long work on the server (research, writing, pictures, video). */
export interface Job<R = Record<string, unknown>> { id: number; kind: string; status: "queued" | "running" | "done" | "error" | "cancelled"; input: Record<string, unknown>; progress: string; result: R; error: string; created: string; updated: string }
const jobsKey = (s: string) => ["p", s, "jobs"] as const;
export const isBusy = (j: Job) => j.status === "queued" || j.status === "running";

export function useJobs(kind = "") {
  const s = useSlug();
  const q = useQuery({ queryKey: jobsKey(s), queryFn: () => api<Job[]>(projectPath(s, "/jobs")), refetchInterval: (x) => (x.state.data?.some(isBusy) ? 1500 : 30_000) });
  return { ...q, data: kind ? q.data?.filter((j) => j.kind === kind) : q.data };
}
const missing = (e: unknown) => e instanceof ApiError && e.status === 404;
/** One job, also after newer ones pushed it off the list. `gone` is only for a job the server no longer has: anything else is asked again. */
export function useJob(id: number | null) {
  const s = useSlug(), all = useJobs(), listed = all.data?.find((j) => j.id === id);
  const one = useQuery({ queryKey: [...jobsKey(s), id], queryFn: () => api<Job>(projectPath(s, `/jobs/${id}`)), enabled: id !== null && !!all.data && !listed, refetchInterval: (x) => (x.state.data ? isBusy(x.state.data) : !missing(x.state.error)) && 1500 });
  return { job: id === null ? undefined : listed ?? one.data, gone: id !== null && !listed && missing(one.error), trouble: !listed && (one.data ? one.isError && isBusy(one.data) : one.errorUpdateCount > 0) };
}
export function useStartJob() {
  const s = useSlug(), qc = useQueryClient();
  return useMutation({ mutationFn: ({ kind, input }: { kind: string; input: object }) => api<Job>(projectPath(s, "/jobs"), { json: { kind, input } }), onSuccess: () => qc.invalidateQueries({ queryKey: jobsKey(s) }) });
}
export function useCancelJob() {
  const s = useSlug(), qc = useQueryClient();
  return useMutation({ mutationFn: (id: number) => api<Job>(projectPath(s, `/jobs/${id}/cancel`), { method: "POST" }), onSuccess: () => qc.invalidateQueries({ queryKey: jobsKey(s) }) });
}
/** Calls back once when a job that was busy while this page was open finishes. */
export function useJobDone(jobs: Job[] | undefined, done: (j: Job) => void) {
  const busy = useRef(new Set<number>()), cb = useRef(done);
  cb.current = done;
  useEffect(() => { for (const j of jobs ?? []) { if (isBusy(j)) busy.current.add(j.id); else if (busy.current.delete(j.id)) cb.current(j); } }, [jobs]);
}

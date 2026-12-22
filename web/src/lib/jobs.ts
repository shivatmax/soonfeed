import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { api, projectPath } from "./api";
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

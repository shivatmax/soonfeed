/** Sending files one at a time, with progress. (fetch can't report how far an upload is, so this uses XMLHttpRequest.) */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { projectPath } from "@/lib/api";
import { keys, useSlug } from "@/lib/data";

export interface Upload { id: number; name: string; percent: number; status: "waiting" | "sending" | "done" | "failed"; error?: string }
const ALLOWED = /\.(png|jpe?g|webp|gif|mp4|mov|m4v|webm|pdf)$/i;
const MAX = 512 * 1024 * 1024;

export const refusal = (file: { name: string; size: number }) =>
  !ALLOWED.test(file.name) ? "Pictures, videos and PDFs only." : !file.size ? "That file is empty." : file.size > MAX ? "That file is over 512 MB." : "";

function send(url: string, file: File, progress: (percent: number) => void) {
  return new Promise<void>((done, fail) => {
    const x = new XMLHttpRequest(), form = new FormData();
    form.append("file", file);
    x.open("POST", url);
    x.upload.onprogress = (e) => { if (e.lengthComputable) progress(Math.round((e.loaded / e.total) * 100)); };
    x.onerror = () => fail(new Error("Soonfeed isn't answering. Is it still running?"));
    x.onload = () => {
      if (x.status < 300) return done();
      let detail: unknown;
      try { detail = JSON.parse(x.responseText).detail; } catch { /* not JSON */ }
      fail(new Error(typeof detail === "string" ? detail : `That didn't work (error ${x.status}).`));
    };
    x.send(form);
  });
}

export function useUploads() {
  const slug = useSlug(), qc = useQueryClient();
  const [list, setList] = useState<Upload[]>([]);
  const n = useRef(0), queue = useRef(Promise.resolve());
  const patch = (id: number, p: Partial<Upload>) => setList((l) => l.map((u) => (u.id === id ? { ...u, ...p } : u)));
  const add = useCallback((files: Iterable<File>) => {
    for (const file of files) {
      const id = ++n.current, no = refusal(file);
      setList((l) => [...l, { id, name: file.name, percent: 0, status: no ? "failed" : "waiting", error: no || undefined }]);
      if (no) continue;
      queue.current = queue.current.then(async () => {
        patch(id, { status: "sending" });
        try {
          await send(`/api${projectPath(slug, "/assets")}`, file, (percent) => patch(id, { percent }));
          patch(id, { status: "done", percent: 100 });
          await qc.invalidateQueries({ queryKey: keys.assets(slug) });
        } catch (e) {
          patch(id, { status: "failed", error: (e as Error).message });
        }
      });
    }
  }, [slug, qc]);
  const clear = () => setList((l) => l.filter((u) => u.status === "waiting" || u.status === "sending"));
  return { list, add, clear };
}

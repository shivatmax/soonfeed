/** One saver per memory file for as long as the page is open, so switching files never drops unsaved words. */
import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { api, projectPath } from "@/lib/api";
import { keys } from "@/lib/data";
import type { MemoryFile } from "@/lib/types";
import { createSaver, type Saver } from "./memorySave";

const savers = new Map<string, Saver>();

export const readMemory = async (slug: string, name: string) => (await api<MemoryFile[]>(projectPath(slug, "/memory"))).find((f) => f.name === name)?.text ?? "";

export async function writeMemory(qc: QueryClient, slug: string, name: string, text: string) {
  const saved = await api<MemoryFile>(projectPath(slug, `/memory/${name}`), { method: "PUT", json: { text } });
  await qc.cancelQueries({ queryKey: keys.memory(slug) }); // an older answer on its way must not undo this
  qc.setQueryData<MemoryFile[]>(keys.memory(slug), (all) => all && (all.some((f) => f.name === name) ? all.map((f) => (f.name === name ? saved : f)) : [...all, saved]));
  return saved.text;
}

if (typeof window !== "undefined") window.addEventListener("beforeunload", (e) => { if ([...savers.values()].some((s) => s.get().status !== "saved")) e.preventDefault(); });

export function useSaver(qc: QueryClient, slug: string, file: MemoryFile) {
  const key = `${slug}/${file.name}`;
  const make = () => {
    let s = savers.get(key);
    if (!s) savers.set(key, (s = createSaver({ read: () => readMemory(slug, file.name), write: (t) => writeMemory(qc, slug, file.name, t) }, file.text)));
    return s;
  };
  const [saver] = useState(make);
  const state = useSyncExternalStore(saver.subscribe, saver.get);
  useEffect(() => saver.seen(file.text), [saver, file.text]);
  useEffect(() => () => void saver.flush(), [saver]);
  return { saver, state };
}

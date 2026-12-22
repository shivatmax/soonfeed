/** Saving memory files safely. People and agents edit them straight on disk, so each save first reads the file again and
    stops if it is no longer what this editor started from. Unsaved words stay here even when you look at another file. */
export interface Disk { read: () => Promise<string>; write: (text: string) => Promise<string> }
export interface SaveState { base: string; draft: string; status: "saved" | "dirty" | "saving" | "conflict" | "error"; disk?: string; error?: string }

export function createSaver(io: Disk, text: string, wait = 900) {
  let state: SaveState = { base: text, draft: text, status: "saved" };
  let timer: ReturnType<typeof setTimeout> | undefined, running: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  const set = (next: Partial<SaveState>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };
  const later = () => { clearTimeout(timer); timer = setTimeout(() => void flush(), wait); };

  async function once() {
    const draft = state.draft;
    set({ status: "saving", error: undefined });
    try {
      const disk = await io.read();
      if (disk !== state.base && disk !== draft) return set({ status: "conflict", disk });
      const saved = disk === draft ? disk : await io.write(draft);
      // words typed while saving are still unsaved
      set(state.draft === draft ? { base: saved, draft: saved, status: "saved" } : { base: saved, status: "dirty" });
    } catch (e) {
      set({ status: "error", error: e instanceof Error ? e.message : "That didn't save." });
    }
  }
  async function flush(): Promise<void> {
    clearTimeout(timer);
    if (running) { await running; return flush(); }
    if (state.status !== "dirty" && state.status !== "error") return;
    running = once().finally(() => { running = null; });
    await running;
    if ((state.status as SaveState["status"]) === "dirty") later();
  }

  return {
    get: () => state,
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    flush,
    edit(draft: string) {
      if (state.status === "conflict") return set({ draft });
      set({ draft, status: draft === state.base && !running ? "saved" : "dirty" });
      if (state.status === "dirty") later();
    },
    /** A fresh look at the disk (the list was loaded again). */
    seen(disk: string) {
      if (running || disk === state.base) return;
      if (state.status === "saved" || disk === state.draft) set({ base: disk, draft: disk, status: "saved", disk: undefined });
      else { clearTimeout(timer); set({ status: "conflict", disk }); }
    },
    /** Write my words over the version just shown. If the disk changed again meanwhile, ask again. */
    async keepMine() {
      if (state.disk === undefined) return;
      set({ base: state.disk, disk: undefined, status: "dirty" });
      await flush();
    },
    takeDisk() {
      if (state.disk === undefined) return;
      set({ base: state.disk, draft: state.disk, disk: undefined, status: "saved" });
    },
  };
}
export type Saver = ReturnType<typeof createSaver>;

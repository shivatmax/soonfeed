/** The words being written. Local text is the truth while someone types: a server answer only ever
    replaces it when there is nothing unsaved here, and otherwise the person chooses. */
import { ApiError } from "@/lib/api";
import { type PostActions, toInput } from "@/lib/data";
import type { Post, PostChanges } from "@/lib/types";
import { type Draft, draftOf, rawTitle } from "./ops";

export const AUTOSAVE_MS = 800;
export type SaveStatus = "saved" | "saving" | "error" | "conflict";
export interface Caret { k: string; start: number; end: number }
export interface Snap { draft: Draft; status: SaveStatus; error: string; other: Post | null; canUndo: boolean; canRedo: boolean; focus: (Caret & { n: number }) | null }

type Fields = { parts: ReturnType<typeof toInput>; title: string; note: string; hooks: string[] };
const FIELDS = ["parts", "title", "note", "hooks"] as const;
/** As the server keeps them. */
export const fields = (d: Draft): Fields => ({ parts: toInput(d.parts), title: d.title.trim(), note: d.note, hooks: d.hooks.filter((h) => h.trim()) });
const serverKey = (p: Post) => JSON.stringify([toInput(p.parts), rawTitle(p), p.note, p.hooks]);
const fieldsIn = (key: string): Fields => { const [parts, title, note, hooks] = JSON.parse(key); return { parts, title, note, hooks }; };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const changesBetween = (from: Fields, to: Fields): PostChanges => Object.fromEntries(FIELDS.filter((k) => !same(from[k], to[k])).map((k) => [k, to[k]]));

/** Names this open tab in its saves. (`randomUUID` would need https away from this computer.) */
const EDITOR = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

export class DraftStore {
  private snap: Snap;
  private listeners = new Set<() => void>();
  private base: string;
  /** The words these changes start from: a field that differs from this was changed here. */
  private sent: Fields;
  private past: { draft: Draft; caret: Caret | null }[] = [];
  private future: { draft: Draft; caret: Caret | null }[] = [];
  private lastKey = "";
  private lastAt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  private focusN = 0;
  private latest: Post;
  private dead = false;
  private readonly backup: string;
  readonly id: number;

  constructor(post: Post, public actions: PostActions, slug: string, private cached: () => Post | undefined) {
    this.id = post.id;
    this.latest = post;
    this.backup = `soonfeed.write.${slug}.${post.id}`;
    const draft = draftOf(post);
    this.base = serverKey(post);
    this.sent = fields(draft);
    this.snap = { draft, status: "saved", error: "", other: null, canUndo: false, canRedo: false, focus: null };
    this.recover(post);
  }

  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  get = () => this.snap;
  private set(more: Partial<Snap>) {
    this.snap = { ...this.snap, ...more, canUndo: this.past.length > 0, canRedo: this.future.length > 0 };
    this.listeners.forEach((l) => l());
  }

  /** Words that never reached the server (closed tab, dead server) come back. */
  private recover(post: Post) {
    try {
      const kept = JSON.parse(localStorage.getItem(this.backup) ?? "null") as { base: string; draft: Draft } | null;
      if (!kept || same(fields(kept.draft), this.sent)) return void localStorage.removeItem(this.backup);
      const moved = kept.base !== this.base;
      this.sent = fieldsIn(kept.base);
      this.base = kept.base; // what these words were written on, until the person picks a version
      this.past.push({ draft: this.snap.draft, caret: null });
      this.snap = { ...this.snap, draft: kept.draft, status: moved ? "conflict" : "saving", other: moved ? post : null, canUndo: true };
    } catch { /* a broken backup is not worth stopping for */ }
  }
  /** Called once the screen is up: recovered words still need saving. */
  start = () => { if (this.snap.status === "saving" && !this.running) this.schedule(); };
  private remember() {
    try {
      if (this.dirty()) localStorage.setItem(this.backup, JSON.stringify({ base: this.base, draft: this.snap.draft }));
      else localStorage.removeItem(this.backup);
    } catch { /* storage full or off: the server save still runs */ }
  }

  dirty = () => !same(fields(this.snap.draft), this.sent);
  /** Words or openings written here that are not in this version. */
  wrote = (p: Post) => {
    const mine = fields(this.snap.draft), theirs = fields(draftOf(p)), was = this.sent;
    return (!same(mine.parts, was.parts) && !same(mine.parts, theirs.parts)) || mine.hooks.some((h) => !was.hooks.includes(h) && !theirs.hooks.includes(h));
  };
  /** True while closing the page would lose something. */
  unsaved = () => this.dirty() || this.running !== null;

  private schedule(ms = AUTOSAVE_MS) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), ms);
  }

  private apply(draft: Draft, caret?: Caret) {
    this.set({ draft, status: this.snap.status === "conflict" ? "conflict" : "saving", error: "", ...(caret ? { focus: { ...caret, n: ++this.focusN } } : {}) });
    this.remember();
    if (this.snap.status !== "conflict") this.schedule();
  }

  /** One change. Typing in the same place without a pause is one step of undo. */
  edit(fn: (d: Draft) => Draft, opts: { key?: string; before?: Caret; after?: Caret } = {}) {
    const next = fn(this.snap.draft);
    if (next === this.snap.draft) return;
    const now = Date.now();
    if (!opts.key || opts.key !== this.lastKey || now - this.lastAt > 1000) {
      this.past.push({ draft: this.snap.draft, caret: opts.before ?? null });
      if (this.past.length > 200) this.past.shift();
    }
    this.lastKey = opts.key ?? "";
    this.lastAt = now;
    this.future = [];
    this.apply(next, opts.after);
  }
  private step(from: DraftStore["past"], to: DraftStore["past"]) {
    const e = from.pop();
    if (!e) return;
    to.push({ draft: this.snap.draft, caret: e.caret });
    this.lastKey = "";
    this.apply(e.draft, e.caret ?? undefined);
  }
  undo = () => { if (this.snap.status === "conflict") this.stand(); this.step(this.past, this.future); };
  redo = () => this.step(this.future, this.past);
  /** While someone chooses, Undo goes back over what was changed here, never past it into a title, note or opening the other version replaced. */
  private stand() {
    const now = this.snap.draft, mine = fields(now), theirs = this.snap.other && fields(draftOf(this.snap.other));
    const kept = Object.fromEntries((["title", "note", "hooks"] as const).filter((k) => theirs && same(mine[k], this.sent[k]) && !same(theirs[k], this.sent[k])).map((k) => [k, now[k]]));
    for (const e of this.past) e.draft = { ...e.draft, ...kept };
    this.past = this.real(this.past, now);
    this.set({});
  }
  /** Without the steps that change nothing any more. */
  private real = (steps: DraftStore["past"], now: Draft) => steps.filter((e, i) => !same(e.draft, steps[i + 1]?.draft ?? now));

  /** The server's copy changed (our own save, another tab, a restore). */
  receive(post: Post) {
    this.latest = post;
    if (this.running || serverKey(post) === this.base) return;
    if (this.dirty()) { clearTimeout(this.timer); this.set({ status: "conflict", other: post }); return; }
    this.adopt(post, ["title", "note", "hooks"]); // these have no Versions, so Undo must not take them back; the words it may
  }
  /** The draft with the fields the other version changed, wherever nothing was changed here (or nothing may be: `fixed`).
      Undo and Redo follow, back from the last step that had the old value, so no step brings one back. */
  private follow(post: Post, only: readonly (keyof Fields)[] = FIELDS, fixed: readonly (keyof Fields)[] = []): Draft {
    const was = this.sent, theirs = draftOf(post, this.snap.draft.parts), now = fields(theirs);
    let draft = this.snap.draft;
    for (const k of only) {
      if (same(was[k], now[k]) && !fixed.includes(k)) continue;
      const old = (d: Draft) => same(fields(d)[k], was[k]), all = old(draft) || fixed.includes(k);
      for (const steps of [this.past, this.future]) {
        const n = all ? steps.length : steps.findLastIndex((e) => old(e.draft)) + 1;
        for (const e of steps.slice(0, n)) e.draft = { ...e.draft, [k]: theirs[k] };
      }
      if (all) draft = { ...draft, [k]: theirs[k] };
    }
    this.past = this.real(this.past, draft);
    this.future = this.real(this.future, draft);
    return draft;
  }
  private adopt(post: Post, only?: readonly (keyof Fields)[]) {
    clearTimeout(this.timer);
    const mine = this.follow(post, only), draft = draftOf(post, this.snap.draft.parts);
    this.base = serverKey(post);
    this.sent = fields(draft);
    if (!same(fields(mine), this.sent)) this.past.push({ draft: mine, caret: null });
    this.future = [];
    this.lastKey = "";
    this.set({ draft, status: "saved", error: "", other: null });
    this.remember();
  }

  useTheirs = () => this.adopt(this.cached() ?? this.snap.other ?? this.latest);
  /** The post went out: its words and openings as posted. A title or note that both sides changed is still for the person to choose. */
  takePosted = () => {
    const other = this.cached() ?? this.snap.other ?? this.latest, was = this.sent, theirs = fields(draftOf(other)), mine = fields(this.snap.draft);
    const both = (["title", "note"] as const).some((k) => !same(mine[k], was[k]) && !same(theirs[k], was[k]) && !same(mine[k], theirs[k]));
    if (!both) return this.keepMine();
    const draft = this.follow(other, ["parts", "hooks"], ["parts", "hooks"]);
    this.sent = { ...was, parts: theirs.parts, hooks: theirs.hooks };
    this.base = JSON.stringify([theirs.parts, was.title, was.note, theirs.hooks]);
    this.set({ draft, other });
    this.remember();
  };
  /** Mine where I changed something, the other version everywhere else. The words of a post that is out are its own. */
  keepMine = () => {
    const other = this.cached() ?? this.snap.other ?? this.latest, draft = this.follow(other, FIELDS, other.status === "published" ? ["parts", "hooks"] : []);
    this.base = serverKey(other);
    this.sent = fields(draftOf(other));
    this.set({ draft, status: "saving", other: null });
    this.remember();
    return this.flush();
  };

  /** Save now. True when the server has everything that is on screen. */
  flush = async (retried = false): Promise<boolean> => {
    clearTimeout(this.timer);
    if (this.running) { await this.running; return this.flush(retried); }
    if (this.dead) return true;
    if (this.snap.status === "conflict") return false;
    if (!this.dirty()) { if (this.snap.status !== "saved") this.set({ status: "saved", error: "" }); return true; }
    const now = this.cached();
    if (now && serverKey(now) !== this.base) { this.set({ status: "conflict", other: now }); return false; }
    const sending = fields(this.snap.draft);
    let retry = false;
    this.set({ status: "saving", error: "" });
    this.running = (async () => {
      try {
        const post = await this.actions.update(this.id, changesBetween(this.sent, sending), (cur) => serverKey(cur) === this.base, EDITOR);
        this.latest = post;
        this.base = serverKey(post);
        this.sent = sending;
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          const other = this.cached() ?? this.latest;
          if (!retried && serverKey(other) === this.base) retry = true; // only the version moved
          else this.set({ status: "conflict", other });
        } else this.set({ status: "error", error: e instanceof Error ? e.message : "That didn't save." });
      }
    })();
    await this.running;
    this.running = null;
    if (retry) return this.flush(true);
    if (this.get().status !== "saving") { this.remember(); return false; }
    this.remember();
    if (this.dirty()) { this.schedule(); return false; }
    this.set({ status: "saved" });
    return true;
  };

  /** Everything typed so far, saved, however many rounds that takes. */
  settle = async (): Promise<boolean> => {
    for (let i = 0; i < 5; i++) {
      if (await this.flush()) return true;
      if (this.get().status !== "saving") return false;
    }
    return false;
  };
  /** The post is going away; stop saving it. */
  drop = (dead = true) => { this.dead = dead; clearTimeout(this.timer); };
}

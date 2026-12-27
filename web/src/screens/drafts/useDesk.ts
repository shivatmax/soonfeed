/** Every change the Drafts screen makes to a story, each with a message and an Undo. A failed one changes nothing. */
import { useMemo } from "react";
import { type PostActions, usePostActions } from "@/lib/data";
import { SITE } from "@/lib/states";
import { fmtDay } from "@/lib/time";
import type { Post, PostChanges } from "@/lib/types";
import { useToast } from "@/ui";
import { dayOf } from "../calendar/dropRules";
import { handAgain } from "../calendar/useMove";
import { days, movers, nameOf, ownTimes, putBack, type Story, swapTimes, timeWords } from "./logic";

const PLANNED = new Set<Post["status"]>(["draft", "approved", "handed_over"]);
type Say = ReturnType<typeof useToast>["say"];
export interface Refusal { post: Post; why: string }

export function makeDesk(actions: PostActions, say: Say, all: () => Post[], tz: () => string, clock: () => number = Date.now) {
  /** All of them, or none. */
  const change = (list: [number, PostChanges][]): Promise<Post[]> => actions.updateAll(list);
  const offer = (text: string, before: Post[], after: Post[]) => {
    const back = putBack(before, after, tz(), clock());
    if (!back) return say(text);
    say(text, { label: "Undo", run: async () => {
      const as = (a: Post, p?: Post) => p && p.local_date === a.local_date && p.local_time === a.local_time && p.sequence_id === a.sequence_id && (p.status === a.status || (a.status === "draft" && p.status === "approved"));
      if (!after.every((a) => as(a, all().find((p) => p.id === a.id)))) throw new Error("Something changed after that, so it can't be undone. Nothing was touched.");
      const cur = all(), one = (list: Post[], id: number) => list.find((p) => p.id === id);
      // A day that got a new post since stays with it. Posts that shared the day before may share it again.
      const on = (p: Post | undefined, like: Post) => !!p && PLANNED.has(p.status) && p.platform === like.platform && !!like.scheduled_at && !!p.scheduled_at && dayOf(p, tz()) === dayOf(like, tz());
      const returning = after.map((a) => one(before, a.id)).filter((b): b is Post => !!b && PLANNED.has(b.status) && !on(one(after, b.id), b));
      if (returning.some((b) => cur.some((p) => !one(after, p.id) && on(p, b) && !on(one(before, p.id), b)))) throw new Error("Another post has that day now, so it can't be undone. Nothing was touched.");
      const done = await change(back);
      const lost = after.some((a) => [one(before, a.id), one(cur, a.id)].some((p) => p?.status === "approved") && (one(done, a.id) ?? one(cur, a.id))?.status !== "approved");
      await handAgain(actions, before, done);
      say(lost ? "Back as it was. Approve it again when you are ready." : "Back as it was");
    } });
  };
  const name = (s: Story) => nameOf(s, 48);
  /** An open question may be about posts that changed since. */
  const fresh = (...list: Story[]) => {
    if (list.some((s) => s.posts.some((p) => all().find((b) => b.id === p.id)?.version !== p.version))) throw new Error("This changed in the meantime. Close it and look again.");
  };
  const each = (s: Story, changes: PostChanges) => s.posts.map((p): [number, PostChanges] => [p.id, changes]);
  const handed = (s: Story, moved: Post[]) => s.posts.filter((p) => p.status === "handed_over" && moved.includes(p)).map((p) => `. Change it in ${SITE[p.platform]}'s scheduler too`).join("");

  return {
    /** On this day at this time. In place of a planned post, each site keeps the time it had. `keep`: at the times the story has already. */
    put: async (story: Story, date: string, time: string, out?: Story, keep = false) => {
      fresh(story, ...(out ? [out] : []));
      const before = all(), times = out ? swapTimes(story.posts, out.posts, date, tz(), clock()) : keep ? ownTimes(story.posts, date, tz(), clock()) : {};
      const after = await actions.choose(story.posts.map((p) => p.id), date, times[story.posts[0]!.id] ?? time, out?.posts.map((p) => p.id), times);
      const mine = after.filter((a) => story.posts.some((p) => p.id === a.id));
      const there = days(before.map((b) => after.find((a) => a.id === b.id) ?? b), tz(), date).find((d) => d.date === date)?.planned.flatMap((s) => s.posts) ?? [];
      const kept = out ? [...new Set(there.filter((p) => !story.posts.some((q) => q.platform === p.platform)).map((p) => p.platform))].map((p) => `. ${SITE[p]} keeps its post`).join("") : "";
      const wordings = after.length > story.posts.length + (out?.posts.length ?? 0) ? ". The other wordings are set aside" : "";
      offer(`${out ? "Swapped. " : ""}${name(story)} is on ${fmtDay(date)} now, ${timeWords(mine, tz())}${kept}${wordings}`, before, after);
    },
    /** Kept for this day, to choose later. */
    option: async (story: Story, date: string, time: string) => {
      fresh(story);
      const before = all();
      offer(`${name(story)} is an option for ${fmtDay(date)} now`, before, await change(each(story, { status: "idea", local_date: date, local_time: time, tz: tz() })));
    },
    /** Off its day: still an option for it, or back among all drafts. */
    off: async (story: Story, keepDay: boolean) => {
      fresh(story);
      const before = all();
      offer(keepDay ? `${name(story)} is only an option for ${fmtDay(story.day!)} now` : `${name(story)} is back in More drafts`, before,
        await change(each(story, keepDay ? { status: "idea" } : { status: "idea", local_date: null, local_time: null })));
    },
    /** Another day and time. A site whose time stays the same is left alone. */
    move: async (story: Story, date: string, times: Record<number, string>) => {
      fresh(story);
      const before = all(), moved = movers(story, date, times, tz()), after = await change(moved.map((p) => [p.id, { local_date: date, local_time: times[p.id], tz: tz() }]));
      offer(`Moved to ${fmtDay(date)}, ${timeWords(story.posts.map((p) => after.find((a) => a.id === p.id) ?? p), tz())}${handed(story, moved)}`, before, after);
    },
    aside: async (story: Story) => { const before = all(); offer("Set aside", before, await change(each(story, { status: "skipped" }))); },
    bringBack: async (story: Story) => { const before = all(); offer(`${name(story)} is back in More drafts`, before, await change(each(story, { status: "idea", local_date: null, local_time: null }))); },
    /** Says yes to every draft of the story as it was read. What is refused comes back with its reason. */
    approve: async (story: Story): Promise<Refusal[]> => {
      const no: Refusal[] = [], drafts = story.posts.filter((p) => p.status === "draft" || p.status === "idea");
      for (const p of drafts) {
        try { await actions.approve(p.id, (cur) => cur.version === p.version); }
        catch (e) { no.push({ post: p, why: e instanceof Error ? e.message : "That didn't work." }); }
      }
      if (!no.length) say("Approved. Nothing is posted until you do it.");
      return no;
    },
    takeBack: async (story: Story) => {
      for (const p of story.posts) if (p.status === "approved") await actions.unapprove(p.id);
      say("Taken back. It is a draft again.");
    },
  };
}
export type Desk = ReturnType<typeof makeDesk>;

export function useDesk(all: () => Post[], tz: () => string): Desk {
  const actions = usePostActions(), { say } = useToast();
  return useMemo(() => makeDesk(actions, say, all, tz), [actions, say, all, tz]);
}

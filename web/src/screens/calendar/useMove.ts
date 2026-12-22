/** Every change the calendar and post menus make, each with a message and an Undo that puts things back. */
import { useMemo } from "react";
import { type PostActions, usePostActions, useProject } from "@/lib/data";
import { SITE } from "@/lib/states";
import { wallToMs } from "@/lib/time";
import type { Post } from "@/lib/types";
import { useToast } from "@/ui";
import { type Plan, whenLabel } from "./dropRules";

type Say = ReturnType<typeof useToast>["say"];
let lastUndo: (() => Promise<void>) | null = null;
/** For ⌘Z: run the newest Undo once. */
export function undoLast() { const run = lastUndo; lastUndo = null; return run?.(); }

/** Keeps keyboard focus on a card that just moved to another day. */
export const focusPost = (id: number) => setTimeout(() => document.querySelector<HTMLElement>(`[data-post="${id}"] .chip-open`)?.focus(), 60);

/** The platform still has this post at this time. */
const sameSlot = (a: Post, b: Post) => a.handed_over_at === b.handed_over_at && Date.parse(a.scheduled_at ?? "") === Date.parse(b.scheduled_at ?? "");

/** After an Undo: marks posts as handed over again, if the platform still has exactly these words at this time. */
export async function handAgain(actions: PostActions, before: Post[], after: Post[]) {
  const back = before.filter((b) => b.status === "handed_over" && after.some((a) => a.id === b.id && a.status === "approved" && a.approved_at === b.approved_at && sameSlot(a, b)));
  await Promise.all(back.map((b) => actions.handOver(b.id)));
}

export function makeMoves(actions: PostActions, say: Say, fail: (e: unknown) => void, projectTz: () => string, clock: () => number = Date.now) {
  const offer = (text: string, back?: () => Promise<unknown>) => {
    if (!back) return say(text);
    let used = false;
    const run = async () => { if (used) return; used = true; try { await back(); } catch (e) { fail(e); } };
    lastUndo = run;
    say(text, { label: "Undo", run });
  };
  const guard = async (job: () => Promise<void>) => { try { await job(); return true; } catch (e) { fail(e); return false; } };

  /** Carry out a plan from dropRules. "ask" is for the caller to answer first. */
  const apply = (post: Post, plan: Plan): Promise<boolean> => {
    if (plan.kind === "noop" || plan.kind === "ask") return Promise.resolve(false);
    if (plan.kind === "no") { say(plan.reason); return Promise.resolve(false); }
    if (plan.kind === "copy" || (plan.kind === "tray" && plan.copy)) return copy(post, plan.kind === "copy" ? plan : null);
    return guard(async () => {
      const before = { local_date: post.local_date, local_time: post.local_time, tz: post.tz };
      const to = plan.kind === "tray" ? { local_date: null, local_time: null } : { local_date: plan.local_date, local_time: plan.local_time };
      await actions.update(post.id, to);
      const old = before.local_date && before.local_time ? wallToMs(before.local_date, before.local_time, before.tz) : null;
      const scheduler = post.status === "handed_over" ? `. Change it in ${SITE[post.platform]}'s scheduler too` : "";
      // the server refuses a time that has passed, so don't offer to go back to one
      const canUndo = old === null || old >= clock() - 60_000;
      offer(`${plan.kind === "tray" ? "Moved to Unscheduled" : `Moved to ${plan.label}`}${scheduler}`, canUndo ? async () => {
        await handAgain(actions, [post], [await actions.update(post.id, before)]);
        say(old === null ? "Back in Unscheduled" : `Back to ${whenLabel(old, before.tz, projectTz())}`);
      } : undefined);
    });
  };

  const copy = (post: Post, when: { local_date: string; local_time: string; label: string } | null) => guard(async () => {
    const made = await actions.duplicate(post.id);
    if (when) {
      try { await actions.update(made.id, { local_date: when.local_date, local_time: when.local_time }); }
      catch (e) { await actions.remove(made.id).catch(() => {}); throw e; }
    }
    offer(when ? `Copied to ${when.label}` : "Copied to Unscheduled", () => actions.remove(made.id));
  });

  const setAside = (post: Post) => guard(async () => {
    await actions.update(post.id, { status: "skipped" });
    offer("Set aside", async () => {
      const now = await actions.update(post.id, { status: post.status === "idea" ? "idea" : "draft" });
      // put your own yes back, only if the post as it is now still has the words you said yes to
      if ((post.status === "approved" || post.status === "handed_over") && now.approved_at === post.approved_at && !now.changed_since_approved) {
        await actions.approve(post.id, (cur) => cur.version === now.version);
        if (post.status === "handed_over" && sameSlot(now, post)) await actions.handOver(post.id);
      }
    });
  });

  const remove = (post: Post) => guard(async () => {
    await actions.remove(post.id);
    offer("Post deleted", () => actions.restore(post.id));
  });

  return { apply, duplicate: (post: Post) => copy(post, null), setAside, remove };
}

export function useMove() {
  const actions = usePostActions(), { say, fail } = useToast(), tz = useProject().data?.tz;
  return useMemo(() => makeMoves(actions, say, fail, () => tz ?? "UTC"), [actions, say, fail, tz]);
}

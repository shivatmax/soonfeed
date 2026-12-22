/** Quiet advice about spacing. Never blocks anything. */
import { postMs } from "@/lib/data";
import { dayDiff, localDate } from "@/lib/time";
import type { Platform, Post } from "@/lib/types";
import { onCalendar } from "./build";

const picture = (p: Post) => p.parts[0]?.media[0]?.asset_id;

export function rhythmHints(posts: Post[], tz: string): Map<number, string[]> {
  const hints = new Map<number, string[]>();
  const add = (p: Post, text: string) => { if (p.status !== "published") hints.set(p.id, [...(hints.get(p.id) ?? []), text]); };
  const timed = onCalendar(posts).filter((p) => postMs(p) !== null).sort((a, b) => postMs(a)! - postMs(b)! || a.id - b.id);
  const day = (p: Post) => localDate(postMs(p)!, tz);

  for (const platform of ["linkedin", "x"] as Platform[]) {
    const lane = timed.filter((p) => p.platform === platform);
    lane.slice(1).forEach((p, i) => {
      const before = lane[i]!, minutes = Math.round((postMs(p)! - postMs(before)!) / 60_000);
      if (platform === "linkedin" && day(p) === day(before)) add(p, "Second LinkedIn post this day");
      if (platform === "x" && minutes < 60) add(p, `${minutes} min after the X post before it`);
      if (picture(p) !== undefined && picture(p) === picture(before)) add(p, "Same picture as the post before");
    });
  }
  for (const id of new Set(timed.map((p) => p.sequence_id).filter((s) => s !== null))) {
    const run = timed.filter((p) => p.sequence_id === id);
    run.slice(1).forEach((p, i) => {
      const gap = dayDiff(day(run[i]!), day(p));
      if (gap > 4) add(p, `${gap} days since the last post in this campaign`);
    });
  }
  return hints;
}

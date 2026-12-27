/** What may move, where it lands, and why not. Pure: no React, no server. Days are the project's, clock times the post's. */
import { postMs } from "@/lib/data";
import { hourOf, type PartId, PARTS, partOf } from "@/lib/dayparts";
import { addDays, dayDiff, fmtDay, localDate, localTime, wallToMs, zoneCity } from "@/lib/time";
import type { Platform, Post } from "@/lib/types";

/** A day, or one part of a day (a stripe of the week). Without a part the post keeps its clock time. */
export type Target = { kind: "day"; day: string; part?: PartId } | { kind: "tray" };
export type Ctx = { projectTz: string; now: number };
export type Placed = { local_date: string; local_time: string; ms: number };
export type Plan =
  | { kind: "no"; reason: string }
  | { kind: "noop" }
  | ({ kind: "move" | "copy"; label: string } & Placed)
  | { kind: "tray"; copy: boolean }
  /** From Unscheduled: the day is known, the time still has to be chosen. */
  | { kind: "ask"; day: string; copy: boolean; part?: PartId };

export const isMovable = (p: Post) => p.status !== "published";

/** The column a post belongs in: the project's day at the moment it is (or was) out. */
export function dayOf(p: Post, projectTz: string): string | null {
  const ms = postMs(p);
  return ms === null ? p.local_date : localDate(ms, projectTz);
}

/** The hour of the project's day a post goes out at. A post with a day and no time counts as morning. */
export function postHour(p: Post, projectTz: string): number {
  const ms = postMs(p);
  return ms === null ? PARTS[0]!.from : hourOf(localTime(ms, projectTz));
}
export const partIdOf = (p: Post, projectTz: string): PartId => partOf(postHour(p, projectTz)).id;

/** Whether all of this part of this day has gone by. Night ends with the day: it also holds the late evening. */
export function slotOver(day: string, part: PartId, { projectTz, now }: Ctx): boolean {
  const today = localDate(now, projectTz);
  if (day !== today) return day < today;
  return part !== "night" && PARTS.find((p) => p.id === part)!.to <= hourOf(localTime(now, projectTz));
}

/** The part's usual time on that day, written as a clock time in the post's zone. */
export function partClock(day: string, part: PartId, tz: string, projectTz: string): string {
  const at = PARTS.find((p) => p.id === part)!.at, ms = wallToMs(day, at, projectTz);
  return ms === null ? at : localTime(ms, tz);
}

export const whenLabel = (ms: number, tz: string, projectTz: string) =>
  `${fmtDay(localDate(ms, tz))} ${localTime(ms, tz)}${tz === projectTz ? "" : ` ${zoneCity(tz)}`}`;

/** The post-zone date on which `time` falls inside the project's `day`. Null if the clocks skip that time. */
export function placeOnDay(day: string, time: string, tz: string, projectTz: string): Placed | null {
  for (const d of [day, addDays(day, -1), addDays(day, 1)]) {
    const ms = wallToMs(d, time, tz);
    if (ms !== null && localDate(ms, projectTz) === day) return { local_date: d, local_time: time, ms };
  }
  return null;
}

const passed = (ms: number, now: number) => ms < now - 60_000;

/** A day and time chosen for a post (drop, Move to, keys). */
export function planAt(post: Post, day: string, time: string, { projectTz, now }: Ctx, copy = false): Plan {
  if (!copy && !isMovable(post)) return { kind: "no", reason: "Posted posts can't move" };
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !/^\d\d:\d\d$/.test(time)) return { kind: "no", reason: "Choose a day and a time" };
  if (day < localDate(now, projectTz)) return { kind: "no", reason: "That day has passed" };
  const placed = placeOnDay(day, time, post.tz, projectTz);
  if (!placed) return { kind: "no", reason: `${time} doesn't exist on ${fmtDay(day)}: the clocks change` };
  if (passed(placed.ms, now)) return { kind: "no", reason: `${time} has already passed` };
  if (!copy && placed.local_date === post.local_date && placed.local_time === post.local_time) return { kind: "noop" };
  return { kind: copy ? "copy" : "move", ...placed, label: whenLabel(placed.ms, post.tz, projectTz) };
}

export function planDrop(post: Post, target: Target, ctx: Ctx, copy = false): Plan {
  if (!copy && !isMovable(post)) return { kind: "no", reason: "Posted posts can't move" };
  if (target.kind === "tray") return !copy && !post.local_date ? { kind: "noop" } : { kind: "tray", copy };
  if (target.day < localDate(ctx.now, ctx.projectTz)) return { kind: "no", reason: "That day has passed" };
  const { day, part } = target;
  if (!post.local_time || !post.local_date) return part && slotOver(day, part, ctx) ? { kind: "no", reason: "That time has passed" } : { kind: "ask", day, copy, part };
  const own = !part || part === partIdOf(post, ctx.projectTz);
  if (own && !copy && day === dayOf(post, ctx.projectTz)) return { kind: "noop" };
  return planAt(post, day, own ? post.local_time : partClock(day, part, post.tz, ctx.projectTz), ctx, copy);
}

/** One or more days left or right, keeping the clock time. */
export function shiftDays(post: Post, n: number, ctx: Ctx): Plan {
  const day = dayOf(post, ctx.projectTz);
  if (!day || !post.local_time) return { kind: "no", reason: "Give it a day first, with Move to" };
  return planAt(post, addDays(day, n), post.local_time, ctx);
}

/** The next day after its own, and never before tomorrow. */
export function nextDayPlan(post: Post, ctx: Ctx): Plan {
  const day = dayOf(post, ctx.projectTz);
  if (!day || !post.local_time) return { kind: "no", reason: "Give it a day first, with Move to" };
  return planAt(post, addDays(day, Math.max(1, dayDiff(day, localDate(ctx.now, ctx.projectTz)) + 1)), post.local_time, ctx);
}

/** Earlier or later by real minutes, stepping over clock changes. */
export function nudge(post: Post, minutes: number, { projectTz, now }: Ctx): Plan {
  if (!isMovable(post)) return { kind: "no", reason: "Posted posts can't move" };
  const from = post.local_date && post.local_time ? wallToMs(post.local_date, post.local_time, post.tz) : null;
  if (from === null) return { kind: "no", reason: "Give it a day first, with Move to" };
  for (let i = 1; i <= 5; i++) {
    const ms = from + minutes * 60_000 * i, d = localDate(ms, post.tz), t = localTime(ms, post.tz);
    // a time that happens twice means the first one on the server, so only take moments that round-trip
    if (wallToMs(d, t, post.tz) !== ms) continue;
    if (passed(ms, now)) return { kind: "no", reason: `${t} has already passed` };
    return { kind: "move", local_date: d, local_time: t, ms, label: whenLabel(ms, post.tz, projectTz) };
  }
  return { kind: "no", reason: "The clocks change there. Use Move to" };
}

/** The clock time this platform's earlier planned posts used most (latest wins a tie), else 09:00. Options that were never used don't count. */
export function usualTime(posts: Post[], platform: Platform, now: number): string {
  const past = posts.filter((p) => p.platform === platform && p.status !== "idea" && p.local_time && p.scheduled_at && Date.parse(p.scheduled_at) < now)
    .sort((a, b) => Date.parse(b.scheduled_at!) - Date.parse(a.scheduled_at!));
  const count = new Map<string, number>();
  for (const p of past) count.set(p.local_time!, (count.get(p.local_time!) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "09:00";
}

/** `time` on `day`, or the next half hour if that has gone by today. */
export function upcomingTime(day: string, time: string, tz: string, projectTz: string, now: number): string {
  const placed = placeOnDay(day, time, tz, projectTz);
  if (placed && !passed(placed.ms, now)) return time;
  const next = (Math.floor(now / 1_800_000) + 1) * 1_800_000;
  return localDate(next, projectTz) === day ? localTime(next, tz) : time;
}

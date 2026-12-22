/** Which posts sit where, for the week, month and list. Pure. */
import { postMs } from "@/lib/data";
import { addDays, localDate, weekStart } from "@/lib/time";
import type { Platform, Post, Sequence } from "@/lib/types";
import { dayOf } from "./dropRules";

export type Filter = "all" | Platform;

/** Options waiting to be picked and posts set aside aren't on the calendar. */
export const onCalendar = (posts: Post[], filter: Filter = "all") =>
  posts.filter((p) => p.state !== "idea" && p.state !== "skipped" && (filter === "all" || p.platform === filter));

const byTime = (a: Post, b: Post) => (postMs(a) ?? Infinity) - (postMs(b) ?? Infinity) || a.id - b.id;

export function daysMap(posts: Post[], tz: string): Map<string, Post[]> {
  const map = new Map<string, Post[]>();
  for (const p of [...posts].sort(byTime)) {
    const day = dayOf(p, tz);
    if (day) map.set(day, [...(map.get(day) ?? []), p]);
  }
  return map;
}
export const unscheduled = (posts: Post[], tz: string) => posts.filter((p) => !dayOf(p, tz) && p.status !== "published").sort((a, b) => a.id - b.id);

export const weekDays = (anchor: string) => Array.from({ length: 7 }, (_, i) => addDays(weekStart(anchor), i));

/** Whole weeks, Monday first, covering the month of `anchor`. */
export function monthDays(anchor: string): string[] {
  const first = `${anchor.slice(0, 7)}-01`, next = `${addDays(first, 31).slice(0, 7)}-01`;
  const days: string[] = [];
  for (let d = weekStart(first); d < next || days.length % 7; d = addDays(d, 1)) days.push(d);
  return days;
}
export const addMonths = (anchor: string, n: number) => {
  const d = new Date(`${anchor.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};

/** Runs of posts that share a day, in the order given. */
export function byDay(posts: Post[], tz: string): [day: string | null, posts: Post[]][] {
  const out: [string | null, Post[]][] = [];
  for (const p of posts) {
    const day = dayOf(p, tz), last = out.at(-1);
    if (last && last[0] === day) last[1].push(p); else out.push([day, [p]]);
  }
  return out;
}

export function listGroups(posts: Post[], tz: string) {
  return {
    upcoming: posts.filter((p) => p.status !== "published" && dayOf(p, tz)).sort(byTime),
    waiting: unscheduled(posts, tz),
    posted: posts.filter((p) => p.status === "published").sort((a, b) => (postMs(b) ?? 0) - (postMs(a) ?? 0)),
  };
}

/** For each campaign with days in this week: the first and last column it covers. */
export function campaignBands(posts: Post[], sequences: Sequence[], days: string[], tz: string) {
  return sequences.flatMap((s) => {
    const own = posts.filter((p) => p.sequence_id === s.id).map((p) => dayOf(p, tz)).filter((d): d is string => !!d).sort();
    const first = own[0], last = own.at(-1);
    if (!first || !last || first > days.at(-1)! || last < days[0]!) return [];
    return [{ id: s.id, name: s.name, from: Math.max(0, days.findIndex((d) => d >= first)), to: days.filter((d) => d <= last).length - 1 }];
  });
}

export const nowIndex = (posts: Post[], now: number) => { const i = posts.findIndex((p) => (postMs(p) ?? 0) > now); return i < 0 ? posts.length : i; };
export const isDay = (s: string | null): s is string => !!s && /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s)) && localDate(Date.parse(s), "UTC") === s;

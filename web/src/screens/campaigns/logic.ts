/** The campaign line as plain arithmetic: order, gaps, what a move takes with it, and where a template lands. */
import { postMs } from "@/lib/data";
import { lay } from "@/ui/HourLine";
import { addDays, dayDiff, localDate, localTime, wallToMs } from "@/lib/time";
import type { Platform, Post, PostChanges } from "@/lib/types";
import type { Template } from "./api";

/** Day and clock time as shown on the line: when it went out, or when it is planned. */
export function slot(p: Post): { date: string; time: string } | null {
  if (p.local_date && p.local_time && !p.published_at) return { date: p.local_date, time: p.local_time };
  const ms = postMs(p);
  return ms === null ? null : { date: localDate(ms, p.tz), time: localTime(ms, p.tz) };
}
export const fixed = (p: Post) => p.status === "published";
export const READY: ReadonlySet<Post["state"]> = new Set(["approved", "planned", "handed_over", "posted"]);

/** A campaign's posts: those on the line in time order, and those with no day yet. Set aside ones are left out. */
export function split(all: Post[], sequenceId: number) {
  const mine = all.filter((p) => p.sequence_id === sequenceId && p.status !== "skipped");
  const placed = mine.filter((p) => slot(p)).sort((a, b) => postMs(a)! - postMs(b)! || a.id - b.id);
  return { mine, placed, loose: mine.filter((p) => !slot(p)) };
}

export const gaps = (placed: Post[]) => placed.slice(1).map((p, i) => dayDiff(slot(placed[i]!)!.date, slot(p)!.date));

/** The smallest gap that keeps `next` after `prev`, so the opposite shift takes back exactly the same posts. */
export function minGap(prev: Post, next: Post): number {
  const date = slot(prev)!.date, at = wallToMs(date, slot(next)!.time, next.tz);
  return at !== null && at > postMs(prev)! ? 0 : 1;
}

/** What a shift takes with it (the same rule as the server): planned, not out, and at or after `fromId`. */
export function moving(all: Post[], fromId?: number): Post[] {
  const can = all.filter((p) => p.scheduled_at && p.status !== "published" && p.status !== "skipped").sort((a, b) => Date.parse(a.scheduled_at!) - Date.parse(b.scheduled_at!));
  if (fromId === undefined) return can;
  const start = can.find((p) => p.id === fromId)?.scheduled_at;
  return start ? can.filter((p) => Date.parse(p.scheduled_at!) >= Date.parse(start)) : [];
}

export function canSwap(a: Post, b: Post, now: number): boolean {
  if (fixed(a) || fixed(b) || !a.scheduled_at || !b.scheduled_at || a.scheduled_at === b.scheduled_at) return false;
  return Date.parse(a.scheduled_at) > now && Date.parse(b.scheduled_at) > now;
}
export const swapChanges = (a: Post, b: Post): [number, PostChanges][] => [
  [a.id, { local_date: b.local_date, local_time: b.local_time, tz: b.tz }],
  [b.id, { local_date: a.local_date, local_time: a.local_time, tz: a.tz }],
];

/** A day and time for a new post after `prev` (and before `next`), never earlier than tomorrow. */
export function newSlot(prev: Post | undefined, next: Post | undefined, today: string): { local_date: string; local_time: string } {
  const a = prev && slot(prev), b = next && slot(next);
  const time = a?.time ?? "09:30";
  let date = a ? addDays(a.date, b ? Math.floor(dayDiff(a.date, b.date) / 2) : 1) : b ? addDays(b.date, -1) : addDays(today, 1);
  if (date <= today) date = addDays(today, 1);
  return { local_date: date, local_time: time };
}

export interface PreviewRow { date: string; time: string; platform: Platform; role: string; past: boolean; warnings: string[] }
export function previewDays(t: Template, anchor: string, times: Partial<Record<Platform, string>>, posts: Post[], tz: string, now: number): PreviewRow[] {
  return t.steps.map((s) => {
    const date = addDays(anchor, s.day), time = times[s.platform] || s.time, ms = wallToMs(date, time, tz);
    const there = posts.filter((p) => p.status !== "skipped" && p.status !== "idea" && slot(p)?.date === date);
    const warnings: string[] = [];
    if ([0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay())) warnings.push("Weekend");
    if (there.length >= 2 || there.some((p) => p.platform === s.platform)) warnings.push(`${there.length} ${there.length === 1 ? "post" : "posts"} already that day`);
    if (ms === null) warnings.push("The clocks skip this time");
    return { date, time, platform: s.platform, role: s.role, past: ms !== null && ms < now, warnings };
  }).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}
export const defaultAnchor = (t: Template, today: string) => addDays(today, 1 - Math.min(0, ...t.steps.map((s) => s.day)));

/** "2027-01-05T16:00Z", for the future feed. */
export const thenAt = (ms: number) => `${new Date(ms).toISOString().slice(0, 16)}Z`;

export const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
export const posts = (n: number) => `${n} ${n === 1 ? "post" : "posts"}`;
/** "5 min after the post", "1 h 30 min after the post", "2 days after the post". */
export function delayWord(min: number): string {
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  return `${[d && days(d), h && `${h} h`, m && `${m} min`].filter(Boolean).join(" ") || "right"} after the post`;
}

/** The first post that still wants work, and the words for doing it. */
export function nextUp(placed: Post[], loose: Post[]): { post: Post; label: string } | null {
  const post = [...placed, ...loose].find((p) => !READY.has(p.state));
  if (!post) return null;
  const label = post.state === "missed" ? "Pick a new time" : post.state === "idea" ? "Pick an option"
    : post.state === "needs" && post.needs.every((n) => n.startsWith("Approve")) ? "Read and approve" : "Finish the draft";
  return { post, label };
}

/** "2 of 4 posts are ready, over 4 days. Next to finish: “Thread”." */
export function leadWords(mine: Post[], placed: Post[], next: Post | null): string {
  if (!mine.length) return "No posts yet. Add the first one, then space the rest a few days apart.";
  const ready = mine.filter((p) => READY.has(p.state)).length;
  const over = placed.length ? `, over ${days(dayDiff(slot(placed[0]!)!.date, slot(placed[placed.length - 1]!)!.date) + 1)}` : "";
  const name = next && (next.title.length > 48 ? `${next.title.slice(0, 46).trimEnd()}…` : next.title);
  return `${ready} of ${mine.length} ${mine.length === 1 ? "post is" : "posts are"} ready${over}.${name ? ` Next to finish: “${name}”` : ""}`;
}

/** The hours the line covers: the posts, with a little air at both ends. */
export function reach(stops: { ms: number }[]): [number, number] {
  const a = stops[0]?.ms ?? 0, b = stops[stops.length - 1]?.ms ?? 0, air = Math.max(6 * 3_600_000, (b - a) * 0.06);
  return [a - air, b + air];
}

/** Whether <HourLine> lies flat at this width. The page lays itself out by it. */
export const liesFlat = (stops: { ms: number; platform: Platform }[], width: number) => !!lay(stops, ...reach(stops), width, true);

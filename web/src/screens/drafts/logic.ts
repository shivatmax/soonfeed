/** Which drafts belong together, which day they are for, and what is left over. Pure: no React, no server. */
import { postMs } from "@/lib/data";
import { SITE } from "@/lib/states";
import { dayDiff, localDate, localTime } from "@/lib/time";
import type { Platform, Post, PostChanges } from "@/lib/types";
import { dayOf, upcomingTime } from "../calendar/dropRules";

/** out: went out that day. plan: goes out that day. option: could go out that day instead. shelf: has no day. */
export type Place = "plan" | "option" | "shelf" | "aside" | "out";
/** One thing told on LinkedIn, X or both. */
export interface Story { key: string; posts: Post[]; place: Place; day: string | null; title: string; /** Other titles, where posts of several stories make room together. */ also?: string[] }
export interface Day { date: string; planned: Story[]; options: Story[]; /** Posted already. */ out: Story[] }

function where(p: Post, tz: string, today: string): { place: Place; day: string | null } | null {
  if (p.status === "skipped") return { place: "aside", day: null };
  const day = dayOf(p, tz);
  if (p.status === "published") return day && day >= today ? { place: "out", day } : null;
  if (p.status === "idea") return day && day >= today ? { place: "option", day } : { place: "shelf", day: null };
  if (!day) return { place: "shelf", day: null };
  // a handed over post whose day is over waits for its link in Today
  return day >= today || p.status !== "handed_over" ? { place: "plan", day } : null;
}

const byTime = (a: Post, b: Post) => (postMs(a) ?? Infinity) - (postMs(b) ?? Infinity) || a.id - b.id;

export function stories(posts: Post[], tz: string, today: string): Story[] {
  const found = new Map<string, { place: Place; day: string | null; posts: Post[] }>();
  for (const p of [...posts].sort(byTime)) {
    const at = where(p, tz, today);
    if (!at) continue;
    const same = p.option_group !== null ? `g${p.option_group}/${p.label}` : p.idea_id !== null ? `i${p.idea_id}` : `p${p.id}`;
    const key = JSON.stringify([at.place, at.day, same]), own = found.get(key);
    if (own) own.posts.push(p); else found.set(key, { ...at, posts: [p] });
  }
  return [...found.values()].flatMap(({ place, day, posts }) => {
    const two = new Set(posts.map((p) => p.platform)).size === posts.length;
    const sets = two ? [[...posts].sort((a, b) => a.platform.localeCompare(b.platform))] : posts.map((p) => [p]);
    return sets.map((own): Story => ({ key: `${place}/${day ?? ""}/${own.map((p) => p.id).join("+")}`, posts: own, place, day, title: own[0]!.title }));
  });
}

/** Every coming day with a post or an option, soonest first. A missed post keeps its old day until it gets a new one. */
export function days(posts: Post[], tz: string, today: string): Day[] {
  const map = new Map<string, Day>();
  for (const s of stories(posts, tz, today)) {
    if (!s.day) continue;
    const day = map.get(s.day) ?? { date: s.day, planned: [], options: [], out: [] };
    map.set(s.day, day);
    (s.place === "plan" ? day.planned : s.place === "out" ? day.out : day.options).push(s);
  }
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const newest = (a: Story, b: Story) => Math.max(...b.posts.map((p) => p.id)) - Math.max(...a.posts.map((p) => p.id));
/** Every draft without a day. An option whose day has passed is free again, so it is here too. */
export const shelf = (posts: Post[], tz: string, today: string) => stories(posts, tz, today).filter((s) => s.place === "shelf").sort(newest);
export const setAside = (posts: Post[], tz: string, today: string) => stories(posts, tz, today).filter((s) => s.place === "aside").sort(newest);

export type Kind = "video" | "picture" | "words";
export function kindOf(s: Story): Kind {
  const media = s.posts.flatMap((p) => p.parts.flatMap((x) => x.media));
  return media.some((m) => m.asset?.kind === "video") ? "video" : media.length ? "picture" : "words";
}
export const fits = (s: Story, kind: Kind | "all", platform: Platform | "all") =>
  (kind === "all" || kindOf(s) === kind) && (platform === "all" || s.posts.some((p) => p.platform === platform));

const only = (s: Story, posts: Post[]): Story => (posts.length === s.posts.length ? s : { ...s, key: `${s.key}/${posts.map((p) => p.id).join("+")}`, posts });
/** What makes room when `option` goes on that day: on each site it is for, the post planned there. A site it is not for keeps its post.
    `ask`: a site has more than one, so somebody has to say which. `held`: a site whose post is out already, or in its scheduler. */
export function room(day: Day, option: Story): { out: Story | null; ask: Story[]; held: Post | null } {
  const mine = new Set(option.posts.map((p) => p.platform)), on = (s: Story) => s.posts.filter((p) => mine.has(p.platform));
  const planned = day.planned.filter((s) => on(s).length), posts = planned.flatMap(on), alone = (p: Post) => posts.filter((q) => q.platform === p.platform).length === 1;
  const held = [...day.out.flatMap(on), ...posts].find((p) => p.status === "published" || (p.status === "handed_over" && alone(p))) ?? null;
  const leave = (s: Story, own: Post[]): Story => ({ ...only(s, own), also: planned.filter((o) => o !== s && o.posts.some((p) => own.includes(p))).map((o) => o.title).filter((t) => t !== s.title) });
  if (posts.every(alone)) return { out: planned[0] ? leave(planned[0], posts) : null, ask: [], held };
  return { out: null, ask: planned.map((s) => leave(s, [...on(s), ...posts.filter((p) => alone(p) && !s.posts.includes(p))])), held };
}
export const heldWords = (p: Post) => (p.status === "published" ? `${SITE[p.platform]} already has its post for this day.` : `The ${SITE[p.platform]} post for this day is already handed over, so it can't be swapped here.`);

export const isApproved = (s: Story) => s.posts.some((p) => p.status === "approved");
export const isHanded = (s: Story) => s.posts.some((p) => p.status === "handed_over");

/** The gaps still to fill, as written. */
export const gaps = (p: Post) => [...new Set(p.parts.flatMap((x) => x.text.match(/\[(?:NEED|TODO|TBD|INSERT)[^\]]*\]/g) ?? []))];
/** What only you can do before a yes, whatever the checks say. */
export const openEnds = (p: Post) => [...gaps(p).map((g) => `Fill in ${g}`), ...p.needs.filter((n) => !n.startsWith("Approve") && !n.startsWith("Fill in"))];
/** What stands between this post and a yes. The yes itself has its own button. */
export const stillNeeds = (p: Post) => [...new Set([...openEnds(p), ...p.checks.findings.filter((f) => f.severity === "hard" && f.rule !== "placeholder").map((f) => f.message)])];

/** The project's clock time of a post. */
export const clock = (p: Post, tz: string) => { const ms = postMs(p); return ms === null ? p.local_time : localTime(ms, tz); };
/** The posts of a story that this day and these times would really move. */
export const movers = (s: Story, date: string, times: Record<number, string>, tz: string) => s.posts.filter((p) => s.day !== date || clock(p, tz) !== times[p.id]);
export function timeWords(posts: Post[], tz: string): string {
  const times = posts.map((p) => clock(p, tz) ?? "No time");
  return new Set(times).size === 1 ? times[0]! : posts.map((p, i) => `${SITE[p.platform]} ${times[i]}`).join(", ");
}
export function whenWords(day: string, today: string): string {
  const n = dayDiff(today, day);
  return n === 0 ? "Today" : n === 1 ? "Tomorrow" : n === -1 ? "Yesterday" : n > 0 ? `In ${n} days` : `${-n} days ago`;
}
export const short = (title: string, max = 60) => { const t = title.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };
const quoted = (titles: string[], max: number) => [...new Set(titles)].map((t) => `“${short(t, max)}”`).join(" and ");
export const nameOf = (s: Story, max = 60) => quoted([s.title, ...(s.also ?? [])], max);
/** What a swap does to a yes that was given, or nothing. Names it when more than one story leaves. */
export const losesYes = (s: Story) => { const yes = s.posts.filter((p) => p.status === "approved").map((p) => p.title); return !yes.length ? "" : s.also?.length ? `${quoted(yes, 60)} is approved. Swapping takes its approval away.` : "The post on this day is approved. Swapping takes its approval away."; };
/** The title only repeats the first line, so the words can stand alone. */
export const saysTitle = (p: Post) => (p.parts[0]?.text.trimStart() ?? "").startsWith(p.title);

/** The time each post had on its day, or the next free one if that has gone by. */
export const ownTimes = (posts: Post[], day: string, tz: string, now: number): Record<number, string> =>
  Object.fromEntries(posts.map((p) => [p.id, upcomingTime(day, clock(p, tz) ?? "09:00", tz, tz, now)]));
/** When each chosen post goes out in place of `out`: at the time its own site had, else at the time of the first. */
export function swapTimes(chosen: Post[], out: Post[], day: string, tz: string, now: number): Record<number, string> {
  return Object.fromEntries(chosen.map((p) => [p.id, upcomingTime(day, clock(out.find((o) => o.platform === p.platform) ?? out[0]!, tz) ?? "09:00", tz, tz, now)]));
}

/** The changes that undo: `before` holds the posts as they were, `after` as the server left them. Null when one can't go back.
    Options step back first, so a day never has more planned than it had. */
export function putBack(before: Post[], after: Post[], tz: string, now: number): [number, PostChanges][] | null {
  const out: [number, PostChanges][] = [];
  for (const a of after) {
    const b = before.find((p) => p.id === a.id);
    if (!b) continue;
    const changes: PostChanges = {};
    if (b.status !== a.status && b.status !== "handed_over" && b.status !== "published") changes.status = b.status === "approved" ? "draft" : b.status;
    if (b.sequence_id !== a.sequence_id) changes.sequence_id = b.sequence_id;
    if (b.local_date !== a.local_date || b.local_time !== a.local_time || b.tz !== a.tz) {
      const over = !!b.scheduled_at && Date.parse(b.scheduled_at) < now - 60_000; // the server refuses a time that has passed
      if (over && b.status !== "idea" && b.status !== "skipped") return null;
      const today = localDate(now, tz), later = over && dayOf(b, tz) === today ? upcomingTime(today, clock(b, tz)!, tz, tz, now) : null;
      if (later && later > clock(b, tz)!) Object.assign(changes, { local_date: today, local_time: later, tz }); // still an option for today, a little later
      else Object.assign(changes, over || !b.local_date ? { local_date: null, local_time: null } : { local_date: b.local_date, local_time: b.local_time, tz: b.tz });
    }
    if (Object.keys(changes).length) out.push([a.id, changes]);
  }
  const last = ([, c]: [number, PostChanges]) => Number(c.status === "draft");
  return out.sort((a, b) => last(a) - last(b));
}

/** The rules of the Today screen and the post kit, kept apart from how they look. */
import { SITE } from "@/lib/states";
import { addDays, fmtDay, localDate, localTime } from "@/lib/time";
import type { Post } from "@/lib/types";

const H = 3_600_000;
const at = (p: Post) => (p.scheduled_at ? Date.parse(p.scheduled_at) : null);
/** Coming ones first, then undated, then missed. Same order as the server's golive.today. */
const rank = (a: Post, b: Post) =>
  Number(a.state === "missed") - Number(b.state === "missed") || Number(at(a) === null) - Number(at(b) === null) || (at(a) ?? 0) - (at(b) ?? 0) || a.id - b.id;

export interface Need { post: Post; reason: string }
export function needsYou(posts: Post[], now: number = Date.now()): Need[] {
  const out: Need[] = posts.filter((p) => p.state === "needs" || p.state === "missed").sort(rank).map((post) => ({ post, reason: post.needs[0] ?? "Needs you" }));
  for (const p of posts) { // the site may still send an earlier version of an option by itself
    const reason = p.state === "idea" && p.needs.find((n) => n.startsWith("You handed"));
    if (reason && now - Date.parse(p.handed_over_at!) <= 90 * 24 * H) out.push({ post: p, reason });
  }
  const seen = new Set<string>(); // an option for a day waits in Drafts and asks for nothing else
  for (const p of posts) {
    const group = `${p.option_group}/${p.platform}`;
    if (p.state !== "idea" || p.local_date || !p.option_group || seen.has(group)) continue;
    seen.add(group);
    out.push({ post: p, reason: "Pick an option" });
  }
  return out;
}

export const next48 = (posts: Post[], now: number) =>
  posts.filter((p) => { const t = at(p); return t !== null && t >= now && t <= now + 48 * H && !["published", "skipped", "idea"].includes(p.status); }).sort((a, b) => at(a)! - at(b)!);

export type Act = "kit" | "open" | "link" | "time" | "pick" | "none";
export interface Headline { text: string; act: Act; post: Post | null }

const short = (p: Post) => { const t = p.title.replace(/\s+/g, " ").trim(); return t.length > 48 ? `${t.slice(0, 47).trimEnd()}…` : t; };
const when = (ms: number, now: number, tz: string) => {
  const day = localDate(ms, tz), today = localDate(now, tz);
  return day === today ? localTime(ms, tz) : `${localTime(ms, tz)} ${day === addDays(today, 1) ? "tomorrow" : `on ${fmtDay(day)}`}`;
};

/** The single next thing, as one sentence and one kind of button. */
export function headline(posts: Post[], now: number, tz: string): Headline {
  const needs = posts.filter((p) => p.state === "needs"), planned = posts.filter((p) => p.state === "planned");
  const groups = [
    planned.filter((p) => at(p)! - now <= H / 2),
    // whichever comes first: a post due within a day, or one that needs you within two
    [...planned.filter((p) => at(p)! - now <= 24 * H), ...needs.filter((p) => at(p) !== null && at(p)! - now <= 48 * H)],
    needs,
    posts.filter((p) => p.state === "missed"),
  ];
  const post = groups.find((g) => g.length)?.slice().sort(rank)[0] ?? needsYou(posts, now)[0]?.post ?? null;
  if (post) {
    const name = `“${short(post)}”`, site = SITE[post.platform], t = at(post);
    if (post.state === "idea" && post.needs.some((n) => n.startsWith("You handed"))) return { text: `Take ${name} out of ${site}'s scheduler.`, act: "open", post };
    if (post.state === "idea") return { text: `Pick an option for ${name}.`, act: "pick", post };
    if (post.state === "planned") return { text: t! <= now ? `Post ${name} on ${site} now.` : `Post ${name} on ${site} at ${when(t!, now, tz)}.`, act: "kit", post };
    if (post.state === "missed") return { text: `${name} missed its time.`, act: "time", post };
    if (post.status === "handed_over") return { text: `Check ${name} went live on ${site}.`, act: "link", post };
    const need = post.needs[0] ?? "";
    if (need.startsWith("Fill in")) return { text: `Fill the gap in ${name}.`, act: "open", post };
    if (need.startsWith("Changed after")) return { text: `Update ${name} in ${site}'s scheduler.`, act: "open", post };
    return { text: t === null ? `Finish ${name}.` : `Approve ${name} before ${when(t, now, tz)}.`, act: "open", post };
  }
  const later = posts.filter((p) => (at(p) ?? 0) > now && (p.state === "handed_over" || p.state === "planned" || p.state === "approved")).sort(rank)[0];
  if (!later) return { text: "Nothing due. Nothing is planned yet.", act: "none", post: null };
  const ms = at(later)!, day = localDate(ms, tz);
  const weekday = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long" }).format(Date.parse(`${day}T00:00:00Z`));
  const label = day === localDate(now, tz) ? "today" : ms - now < 6 * 24 * H ? weekday : fmtDay(day);
  return { text: `Nothing due. Next post ${label} ${localTime(ms, tz)}.`, act: "none", post: later };
}

export interface Medians { linkedin: { impressions: number | null; n: number }; x: { impressions: number | null; n: number } }
export function mediansLine(m: Medians): string {
  const parts = (["linkedin", "x"] as const).filter((k) => m[k].impressions !== null)
    .map((k) => `${SITE[k]} ${m[k].impressions!.toLocaleString("en-GB")} impressions, from ${m[k].n} ${m[k].n === 1 ? "post" : "posts"}`);
  return parts.length ? `The middle post got: ${parts.join("; ")}.` : "No impressions logged yet.";
}

/* ---- the post kit */
export interface Step { id: string; title: string; detail: string; action: "copy" | "open" | "download" | "time" | "confirm" | "link" | "start" | "files" | "note"; value: unknown; when: "now" | "later" }
export interface Kit { post_id: number; version: number; mode: "scheduler" | "yourself"; why: string; blocked: string; scheduled_at: string | null; tz: string; steps: Step[] }

/** A tick counts only while the step still says the same thing: change the words or the time and it comes back. */
const mark = (s: Step) => JSON.stringify([s.title, s.value]);
export const tickKey = (slug: string, post: number) => `soonfeed.kit.${slug}.${post}`;
export function readTicks(key: string): Record<string, string> {
  try { const got: unknown = JSON.parse(sessionStorage.getItem(key) ?? "{}"); return got && typeof got === "object" ? (got as Record<string, string>) : {}; }
  catch { return {}; }
}
export const isTicked = (ticks: Record<string, string>, s: Step) => ticks[s.id] === mark(s);
export function setTick(key: string, ticks: Record<string, string>, s: Step, on: boolean): Record<string, string> {
  const next = { ...ticks };
  if (on) next[s.id] = mark(s); else delete next[s.id];
  try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode: ticks last while the sheet is open */ }
  return next;
}

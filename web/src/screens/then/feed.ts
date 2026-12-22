/** What both feeds hold at a moment. Pure: no clock, no zone, no network. */
import { minutesIn } from "@/lib/parts";
import type { Part, Platform, Post } from "@/lib/types";

export interface Options { includeDrafts: boolean }
export type Mark = "Draft" | "Needs you" | null;
export interface FeedItem { post: Post; at: number; parts: Part[]; mark: Mark }
export interface PlatformFeed { items: FeedItem[]; earlier: Post[] }

/** When the post is (or was) out. Null if unknown, or if it may not appear at all. */
export function stampMs(p: Post): number | null {
  const s = p.status === "published" ? p.published_at : p.status === "approved" || p.status === "handed_over" || p.status === "draft" ? p.scheduled_at : null;
  if (!s || p.state === "missed" || p.state === "skipped" || p.state === "idea") return null;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
}

export const markOf = (p: Post): Mark => (p.status === "published" ? null : p.state === "needs" ? "Needs you" : p.status === "draft" ? "Draft" : null);

/** Every post that has a moment, soonest first. A handed-over post stays after its time: the platform publishes it, not us. */
export function timed(posts: readonly Post[], { includeDrafts }: Options): { post: Post; at: number; mark: Mark }[] {
  return posts
    .flatMap((post) => {
      const at = stampMs(post), mark = markOf(post);
      return at === null || (mark && !includeDrafts && post.status !== "handed_over") ? [] : [{ post, at, mark }];
    })
    .sort((a, b) => a.at - b.at || a.post.id - b.post.id);
}

/** A reply or first comment has its own time: the post's plus every delay down to it. */
function partsBy(p: Post, at: number, atMs: number) {
  const after = minutesIn(p.parts);
  return p.parts.filter((x, i) => x.role === "body" || at + after[i]! * 60_000 <= atMs);
}

export function feedAt(posts: readonly Post[], atMs: number, options: Options): Record<Platform, PlatformFeed> {
  const feed: Record<Platform, PlatformFeed> = { linkedin: { items: [], earlier: [] }, x: { items: [], earlier: [] } };
  for (const t of timed(posts, options).reverse()) {
    if (t.at <= atMs) feed[t.post.platform].items.push({ ...t, parts: partsBy(t.post, t.at, atMs) });
  }
  for (const p of posts) if (p.status === "published" && stampMs(p) === null) feed[p.platform].earlier.push(p);
  return feed;
}

/** What is still to come, soonest first, with all its parts. */
export function upcoming(posts: readonly Post[], atMs: number, options: Options): Record<Platform, FeedItem[]> {
  const out: Record<Platform, FeedItem[]> = { linkedin: [], x: [] };
  for (const t of timed(posts, options)) if (t.at > atMs) out[t.post.platform].push({ ...t, parts: t.post.parts });
  return out;
}

export function inWords(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return `in ${m} min`;
  if (m < 48 * 60) return `in ${Math.round(m / 60)} h`;
  return `in ${Math.round(m / 1440)} days`;
}

export const pictureOf = (item: { post: Post }) => item.post.parts[0]?.media[0] ?? null;

/** Sameness worth a second look on a profile. */
export function wallWarnings(list: FeedItem[]): string[] {
  let text = 0, longest = 0, twice = false;
  list.forEach((item, i) => {
    const pic = pictureOf(item);
    text = pic ? 0 : text + 1;
    longest = Math.max(longest, text);
    if (pic && i > 0 && pictureOf(list[i - 1]!)?.asset_id === pic.asset_id) twice = true;
  });
  return [...(longest >= 3 ? [`${longest} text posts in a row.`] : []), ...(twice ? ["The same picture twice in a row."] : [])];
}

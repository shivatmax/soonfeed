import { describe, expect, it } from "vitest";
import type { Part, Post } from "@/lib/types";
import { feedAt, inWords, stampMs, upcoming, wallWarnings } from "./feed";
import { post, part } from "./fixtures";

const T = Date.parse("2026-01-08T21:30:00Z");
const M = 60_000;
const ids = (posts: Post[], at: number, includeDrafts = false) => {
  const f = feedAt(posts, at, { includeDrafts });
  return { linkedin: f.linkedin.items.map((i) => i.post.id), x: f.x.items.map((i) => i.post.id) };
};

describe("feedAt", () => {
  it("shows a planned post from its exact minute, on its platform only", () => {
    const posts = [post(1, "linkedin", { at: "2026-01-08T21:30:00Z" })];
    expect(ids(posts, T - 1).linkedin).toEqual([]);
    expect(ids(posts, T)).toEqual({ linkedin: [1], x: [] });
  });
  it("lists newest first, equal times by newest id", () => {
    const posts = [post(1, "x", { at: "2026-01-01T10:00:00Z" }), post(2, "x", { at: "2026-01-02T10:00:00Z" }), post(3, "x", { at: "2026-01-01T10:00:00Z" })];
    expect(ids(posts, T).x).toEqual([2, 3, 1]);
  });
  it("reads zone offsets in the stored moment", () => {
    const posts = [post(1, "x", { at: "2026-01-09T03:00:00+05:30" })]; // 21:30Z on the 8th
    expect(ids(posts, T).x).toEqual([1]);
    expect(ids(posts, T - M).x).toEqual([]);
  });
  it("uses published_at for posted ones, not the plan", () => {
    const posts = [post(1, "x", { status: "published", state: "posted", at: "2026-01-20T10:00:00Z", published: "2026-01-05T10:00:00Z" })];
    expect(ids(posts, T).x).toEqual([1]);
    expect(feedAt(posts, T, { includeDrafts: false }).x.items[0]!.at).toBe(Date.parse("2026-01-05T10:00:00Z"));
  });
  it("shows handed over like planned", () => {
    expect(ids([post(1, "x", { status: "handed_over", state: "handed_over", at: "2026-01-08T10:00:00Z" })], T).x).toEqual([1]);
  });
  it("never shows missed, skipped, ideas or unscheduled posts, even with drafts on", () => {
    const at = "2026-01-08T10:00:00Z";
    const posts = [
      post(1, "x", { status: "approved", state: "missed", at }), post(2, "x", { status: "skipped", state: "skipped", at }),
      post(3, "x", { status: "idea", state: "idea", at }), post(4, "x", { status: "approved", state: "approved" }),
      post(5, "x", { status: "draft", state: "draft" }), post(6, "x", { status: "draft", state: "missed", at }),
    ];
    expect(ids(posts, T, true).x).toEqual([]);
    expect(feedAt(posts, T, { includeDrafts: true }).x.earlier).toEqual([]);
  });
  it("keeps drafts and needs-you posts for Include drafts, and marks them", () => {
    const at = "2026-01-08T10:00:00Z";
    const posts = [post(1, "x", { status: "draft", state: "draft", at }), post(2, "x", { status: "draft", state: "needs", at }), post(3, "x", { status: "handed_over", state: "needs", at })];
    expect(ids(posts.slice(0, 2), T).x).toEqual([]);
    expect(feedAt(posts, T, { includeDrafts: true }).x.items.map((i) => i.mark)).toEqual(["Needs you", "Needs you", "Draft"]);
  });
  it("keeps a handed-over post after its time: the platform sent it, only its link is missing here", () => {
    const posts = [post(3, "x", { status: "handed_over", state: "needs", at: "2026-01-08T10:00:00Z" })];
    expect(feedAt(posts, T, { includeDrafts: false }).x.items.map((i) => [i.post.id, i.mark])).toEqual([[3, "Needs you"]]);
  });
  it("adds replies and first comments only once their own time has come, each delay counted from the one above", () => {
    const parts: Part[] = [part("body"), part("reply", 0), part("first_comment", 10), part("reply", 60), part("reply", 30)];
    const posts = [post(1, "linkedin", { at: "2026-01-08T21:30:00Z", parts })];
    const shown = (at: number) => feedAt(posts, at, { includeDrafts: false }).linkedin.items[0]!.parts.map((p) => p.delay_min);
    expect(shown(T)).toEqual([0, 0]);
    expect(shown(T + 10 * M)).toEqual([0, 0, 10]);
    expect(shown(T + 69 * M)).toEqual([0, 0, 10]);
    expect(shown(T + 70 * M)).toEqual([0, 0, 10, 60]);
    expect(shown(T + 100 * M)).toEqual([0, 0, 10, 60, 30]);
  });
  it("counts reply delays from the real time once posted", () => {
    const posts = [post(1, "x", { status: "published", state: "posted", at: "2026-01-08T09:00:00Z", published: "2026-01-08T21:00:00Z", parts: [part("body"), part("reply", 45)] })];
    expect(feedAt(posts, T, { includeDrafts: false }).x.items[0]!.parts).toHaveLength(1);
  });
  it("puts posted ones without a known time under earlier, not in the feed", () => {
    const posts = [post(1, "linkedin", { status: "published", state: "posted", raw: "5mo" })];
    const f = feedAt(posts, T, { includeDrafts: false }).linkedin;
    expect(f.items).toEqual([]);
    expect(f.earlier.map((p) => p.id)).toEqual([1]);
    expect(stampMs(posts[0]!)).toBeNull();
  });
});

describe("what comes next", () => {
  it("gives later posts soonest first, per platform, following the drafts switch", () => {
    const posts = [post(1, "x", { at: "2026-01-10T10:00:00Z" }), post(2, "x", { at: "2026-01-09T10:00:00Z" }), post(3, "x", { status: "draft", state: "draft", at: "2026-01-09T01:00:00Z" })];
    expect(upcoming(posts, T, { includeDrafts: false }).x.map((i) => i.post.id)).toEqual([2, 1]);
    expect(upcoming(posts, T, { includeDrafts: true }).x.map((i) => i.post.id)).toEqual([3, 2, 1]);
  });
  it("words the wait", () => {
    expect(inWords(40 * M)).toBe("in 40 min");
    expect(inWords(25 * 60 * M)).toBe("in 25 h");
    expect(inWords(72 * 60 * M)).toBe("in 3 days");
  });
  it("warns about three text posts or one picture twice in a row", () => {
    const pic = (id: number) => [part("body", 0, id)];
    const list = (posts: Post[]) => upcoming(posts, T, { includeDrafts: false }).x;
    const at = (d: number) => `2026-01-1${d}T10:00:00Z`;
    expect(wallWarnings(list([post(1, "x", { at: at(0) }), post(2, "x", { at: at(1) }), post(3, "x", { at: at(2) })]))).toEqual(["3 text posts in a row."]);
    expect(wallWarnings(list([post(1, "x", { at: at(0), parts: pic(7) }), post(2, "x", { at: at(1), parts: pic(7) })]))).toEqual(["The same picture twice in a row."]);
    expect(wallWarnings(list([post(1, "x", { at: at(0), parts: pic(7) }), post(2, "x", { at: at(1) }), post(3, "x", { at: at(2), parts: pic(7) })]))).toEqual([]);
  });
});

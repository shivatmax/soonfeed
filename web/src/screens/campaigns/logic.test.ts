import { describe, expect, it } from "vitest";
import type { Post } from "@/lib/types";
import { canSwap, defaultAnchor, delayWord, gaps, leadWords, liesFlat, minGap, moving, newSlot, nextUp, previewDays, slot, swapChanges, thenAt } from "./logic";
import type { Template } from "./api";

let n = 0;
const post = (date: string | null, time: string | null = "09:00", more: Partial<Post> = {}): Post => ({
  id: ++n, platform: "x", status: "draft", local_date: date, local_time: date ? time : null, tz: "UTC",
  scheduled_at: date ? `${date}T${time}:00Z` : null, published_at: null, ...more,
} as Post);

describe("gaps", () => {
  it("counts whole days between neighbours, across months and a clock change", () => {
    const list = [post("2026-01-30"), post("2026-02-02"), post("2026-02-02", "18:00"), post("2026-03-09")];
    expect(gaps(list)).toEqual([3, 0, 35]);
  });
  it("won't let a post slide to before its neighbour", () => {
    expect(minGap(post("2027-01-01", "18:00"), post("2027-01-04", "09:00"))).toBe(1);
    expect(minGap(post("2027-01-01", "09:00"), post("2027-01-04", "18:00"))).toBe(0);
    expect(minGap(post("2027-01-01", "09:00"), post("2027-01-04", "09:00"))).toBe(1);
  });
});

describe("how many move", () => {
  const a = post("2027-01-01"), posted = post("2027-01-02", "09:00", { status: "published" }), b = post("2027-01-03"),
    skipped = post("2027-01-04", "09:00", { status: "skipped" }), c = post("2027-01-05"), loose = post(null);
  const all = [c, a, posted, b, skipped, loose];
  it("is this one and every later one that isn't fixed, like the server", () => {
    expect(moving(all, b.id).map((p) => p.id)).toEqual([b.id, c.id]);
  });
  it("is every placed, unposted post for Shift all", () => {
    expect(moving(all).map((p) => p.id)).toEqual([a.id, b.id, c.id]);
  });
});

it("a posted post stands on the day it went out, not the day it was planned", () => {
  expect(slot(post("2027-01-01", "09:00", { status: "published", published_at: "2027-01-05T10:30:00Z" }))).toEqual({ date: "2027-01-05", time: "10:30" });
  expect(slot(post("2027-01-01", "09:00"))).toEqual({ date: "2027-01-01", time: "09:00" });
});

it("words a delay from the post exactly", () => {
  expect([0, 5, 60, 90, 1440, 2 * 1440 + 125].map(delayWord)).toEqual(["right after the post", "5 min after the post", "1 h after the post", "1 h 30 min after the post", "1 day after the post", "2 days 2 h 5 min after the post"]);
});

describe("swap", () => {
  const now = Date.parse("2026-12-01T00:00:00Z");
  const a = post("2027-01-01", "09:00"), b = post("2027-01-03", "18:00", { tz: "Asia/Kolkata" });
  it("exchanges day, time and zone", () => {
    expect(swapChanges(a, b)).toEqual([
      [a.id, { local_date: "2027-01-03", local_time: "18:00", tz: "Asia/Kolkata" }],
      [b.id, { local_date: "2027-01-01", local_time: "09:00", tz: "UTC" }],
    ]);
  });
  it("refuses posted posts, identical slots and slots that have passed", () => {
    expect(canSwap(a, b, now)).toBe(true);
    expect(canSwap(a, post("2027-01-02", "09:00", { status: "published" }), now)).toBe(false);
    expect(canSwap(a, post("2027-01-01", "09:00"), now)).toBe(false);
    expect(canSwap(a, post("2026-11-01"), now)).toBe(false);
  });
});

describe("template preview", () => {
  const t = { steps: [{ day: -3, time: "09:00", platform: "linkedin", role: "Teaser" }, { day: 0, time: "10:00", platform: "x", role: "Launch" }] } as Template;
  const now = Date.parse("2026-12-01T00:00:00Z");
  it("lays out the days with weekend, crowded and past warnings", () => {
    const taken = [post("2027-01-04"), post("2027-01-04", "12:00"), post("2027-01-04", "13:00", { status: "skipped" })];
    const rows = previewDays(t, "2027-01-05", { x: "17:00" }, taken, "UTC", now);
    expect(rows.map((r) => [r.date, r.time, r.role])).toEqual([["2027-01-02", "09:00", "Teaser"], ["2027-01-05", "17:00", "Launch"]]);
    expect(rows[0]!.warnings).toEqual(["Weekend"]);
    expect(previewDays(t, "2027-01-07", {}, taken, "UTC", now)[0]!.warnings).toEqual(["2 posts already that day"]);
    expect(previewDays(t, "2026-12-02", {}, [], "UTC", now)[0]!.past).toBe(true);
  });
  it("starts far enough ahead that nothing is in the past", () => {
    expect(defaultAnchor(t, "2026-12-30")).toBe("2027-01-03");
  });
});

it("picks a free slot between two posts and never in the past", () => {
  expect(newSlot(post("2027-01-01", "16:00"), post("2027-01-05"), "2026-12-01")).toEqual({ local_date: "2027-01-03", local_time: "16:00" });
  expect(newSlot(post("2027-01-01", "16:00"), undefined, "2026-12-01")).toEqual({ local_date: "2027-01-02", local_time: "16:00" });
  expect(newSlot(post("2026-01-01", "16:00"), undefined, "2026-12-01")).toEqual({ local_date: "2026-12-02", local_time: "16:00" });
  expect(newSlot(undefined, undefined, "2026-12-01")).toEqual({ local_date: "2026-12-02", local_time: "09:30" });
});

it("links the future feed to the moment in UTC", () => {
  expect(thenAt(Date.parse("2027-01-05T16:00:00Z"))).toBe("2027-01-05T16:00Z");
});

describe("what to do next", () => {
  const done = post("2027-01-01", "09:00", { state: "planned", title: "One", needs: [] });
  const read = post("2027-01-02", "09:00", { state: "needs", title: "Two", needs: ["Approve it before its time"] });
  const gap = post("2027-01-03", "09:00", { state: "needs", title: "Three", needs: ["Fill in the [NEED] gap", "Approve it before its time"] });
  it("asks for the first unfinished post, in words that fit it", () => {
    expect(nextUp([done, read, gap], [])).toEqual({ post: read, label: "Read and approve" });
    expect(nextUp([done, gap], [])?.label).toBe("Finish the draft");
    expect(nextUp([done], [])).toBeNull();
  });
  it("says how far along the campaign is", () => {
    expect(leadWords([done, read, gap], [done, read, gap], read)).toBe("1 of 3 posts are ready, over 3 days. Next to finish: “Two”");
    expect(leadWords([done], [done], null)).toBe("1 of 1 post is ready, over 1 day.");
  });
  it("lies flat only when there is room between the posts", () => {
    const at = (day: number, hour: number) => ({ ms: Date.UTC(2027, 0, day, hour), platform: "x" as const });
    expect(liesFlat([at(1, 9), at(4, 9), at(8, 9)], 1300)).toBe(true);
    expect(liesFlat([at(1, 9), at(4, 9), at(8, 9)], 700)).toBe(false);
    expect(liesFlat([at(1, 9), at(1, 10), at(8, 9)], 1300)).toBe(false);
  });
});

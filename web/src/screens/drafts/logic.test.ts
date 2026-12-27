import { describe, expect, it } from "vitest";
import type { AssetRef, Media, Post } from "@/lib/types";
import { post } from "../calendar/fixtures";
import { days, fits, gaps, kindOf, putBack, setAside, shelf, stillNeeds, stories, swapTimes, timeWords, whenWords } from "./logic";

const TZ = "Asia/Kolkata", TODAY = "2027-01-04", NOW = Date.parse("2027-01-04T06:00:00Z"); // 11:30 in Kolkata
const loose = { local_date: null, local_time: null };
const file = (kind: AssetRef["kind"]): Media => ({ asset_id: 7, alt_text: "", poster_asset_id: null, poster: null, asset: { id: 7, kind, url: "files/7", width: 4, height: 5, duration_s: null, description: "", ai_made: false } });
const having = (kind: AssetRef["kind"]): Post["parts"] => [{ role: "body", text: "x", delay_min: 0, media: [file(kind)] }];
const ids = (list: { posts: Post[] }[]) => list.map((s) => s.posts.map((p) => p.id));

describe("stories", () => {
  it("pairs LinkedIn and X by option group and label, else by idea, LinkedIn first", () => {
    const got = stories([
      post({ id: 1, platform: "x", option_group: "g", label: "A" }), post({ id: 2, option_group: "g", label: "A" }), post({ id: 3, option_group: "g", label: "B" }),
      post({ id: 4, idea_id: 9 }), post({ id: 5, idea_id: 9, platform: "x" }), post({ id: 6 }), post({ id: 7 }),
    ], TZ, TODAY);
    expect(ids(got)).toEqual([[2, 1], [3], [4, 5], [6], [7]]);
  });
  it("never puts two posts of one site in a story", () => {
    expect(ids(stories([post({ id: 1, idea_id: 9 }), post({ id: 2, idea_id: 9 }), post({ id: 3, idea_id: 9, platform: "x" })], TZ, TODAY))).toEqual([[1], [2], [3]]);
  });
  it("splits a story over its days, and a planned post from an option", () => {
    const got = stories([post({ id: 1, idea_id: 9 }), post({ id: 2, idea_id: 9, platform: "x", local_date: "2027-01-06" }), post({ id: 3, idea_id: 9, platform: "x", status: "idea", state: "idea" })], TZ, TODAY);
    expect(ids(got)).toEqual([[1], [3], [2]]);
    expect(new Set(got.map((s) => s.key)).size).toBe(3);
  });
});

describe("days and shelf", () => {
  const all = [
    post({ id: 1, local_date: "2027-01-06" }), post({ id: 2, status: "idea", state: "idea" }), post({ id: 3, status: "approved", state: "planned" }),
    post({ id: 4, status: "idea", state: "idea", ...loose }), post({ id: 5, ...loose }), post({ id: 6, status: "idea", state: "idea", local_date: "2027-01-02" }),
    post({ id: 7, state: "missed", local_date: "2027-01-03" }), post({ id: 8, status: "published", state: "posted" }), post({ id: 9, status: "skipped", state: "skipped" }),
    post({ id: 10, status: "idea", state: "idea", local_date: "2027-01-08" }), post({ id: 11, status: "handed_over", state: "needs", local_date: "2027-01-02" }),
  ];
  it("lists each day in order with its plan and its options, and a missed one that still needs a day", () => {
    expect(days(all, TZ, TODAY).map((d) => [d.date, ids(d.planned), ids(d.options)])).toEqual([
      ["2027-01-03", [[7]], []], ["2027-01-05", [[3]], [[2]]], ["2027-01-06", [[1]], []], ["2027-01-08", [], [[10]]],
    ]);
  });
  it("keeps drafts without a day on the shelf, with options whose day has passed, newest first", () => {
    expect(ids(shelf(all, TZ, TODAY))).toEqual([[6], [5], [4]]);
    expect(ids(setAside(all, TZ, TODAY))).toEqual([[9]]);
  });
  it("puts a post on the project's day, not its own zone's", () => {
    expect(days([post({ local_date: "2027-01-05", local_time: "21:30", tz: "America/New_York" })], TZ, TODAY)[0]!.date).toBe("2027-01-06");
  });
});

it("filters by what is in the post and by site", () => {
  const [video, picture, words] = stories([post({ id: 1, parts: having("video") }), post({ id: 2, platform: "x", parts: having("image") }), post({ id: 3 })], TZ, TODAY);
  expect([video, picture, words].map((s) => kindOf(s!))).toEqual(["video", "picture", "words"]);
  expect(fits(video!, "video", "all")).toBe(true);
  expect(fits(video!, "picture", "all")).toBe(false);
  expect(fits(picture!, "all", "x")).toBe(true);
  expect(fits(picture!, "all", "linkedin")).toBe(false);
});

it("says what a post still needs, gaps in full and never the approving itself", () => {
  const p = post({ needs: ["Fill in the [NEED] gap", "Approve it before its time"], parts: [{ role: "body", text: "Out on [NEED: date], see [NEED: link]", delay_min: 0, media: [] }],
    checks: { ok: false, findings: [{ rule: "placeholder", severity: "hard", message: "Fill the gap", quote: "", part: 0 }, { rule: "alt-text", severity: "hard", message: "Describe the picture", quote: "", part: 0 }, { rule: "dash", severity: "soft", message: "A dash", quote: "", part: 0 }] } });
  expect(gaps(p)).toEqual(["[NEED: date]", "[NEED: link]"]);
  expect(stillNeeds(p)).toEqual(["Fill in [NEED: date]", "Fill in [NEED: link]", "Describe the picture"]);
});

it("says times once when they are the same", () => {
  const li = post({ id: 1, idea_id: 1 }), x = post({ id: 2, idea_id: 1, platform: "x" });
  expect(timeWords([li, x], TZ)).toBe("21:30");
  expect(timeWords([li, { ...x, ...post({ local_time: "22:15" }), platform: "x" }], TZ)).toBe("LinkedIn 21:30, X 22:15");
  expect(["2027-01-03", TODAY, "2027-01-05", "2027-01-09"].map((d) => whenWords(d, TODAY))).toEqual(["Yesterday", "Today", "Tomorrow", "In 5 days"]);
});

it("a swap keeps each site's own time, and never one that has passed", () => {
  const li = post({ id: 1 }), x = post({ id: 2, platform: "x", local_time: "22:15" }), out = [post({ id: 3, local_time: "09:00" }), post({ id: 4, platform: "x", local_time: "10:00" })];
  expect(swapTimes([li, x], out, "2027-01-05", TZ, NOW)).toEqual({ 1: "09:00", 2: "10:00" });
  expect(swapTimes([x], [out[0]!], "2027-01-05", TZ, NOW)).toEqual({ 2: "09:00" });
  expect(swapTimes([li], out, TODAY, TZ, NOW)).toEqual({ 1: "12:00" });
});

describe("Undo", () => {
  const option = post({ id: 1, status: "idea", state: "idea" }), plan = post({ id: 2, status: "approved", state: "planned" });
  it("puts back day, time and draft or idea; an approval is not given back by itself", () => {
    const after = [{ ...option, status: "draft" as const }, { ...plan, status: "idea" as const }];
    expect(putBack([plan, option], after, TZ, NOW)).toEqual([[1, { status: "idea" }], [2, { status: "draft" }]]);
    expect(putBack([plan], [{ ...plan, local_time: "10:00" }], TZ, NOW)).toEqual([[2, { local_date: "2027-01-05", local_time: "21:30", tz: TZ }]]);
  });
  it("an option from a day that passed goes back to the shelf, a missed post can't go back", () => {
    const old = post({ id: 1, status: "idea", state: "idea", local_date: "2027-01-01" });
    expect(putBack([old], [{ ...old, status: "draft", local_date: "2027-01-05" }], TZ, NOW)).toEqual([[1, { status: "idea", local_date: null, local_time: null }]]);
    const missed = post({ id: 1, state: "missed", local_date: "2027-01-01" });
    expect(putBack([missed], [{ ...missed, local_date: "2027-01-05" }], TZ, NOW)).toBeNull();
  });
  it("an option for today whose time went by stays an option for today, and a campaign is given back", () => {
    const early = post({ id: 1, status: "idea", state: "idea", local_date: TODAY, local_time: "07:00", sequence_id: null });
    expect(putBack([early], [{ ...early, status: "draft", local_time: "12:00", sequence_id: 3 }], TZ, NOW)).toEqual([[1, { status: "idea", sequence_id: null, local_date: TODAY, local_time: "12:00", tz: TZ }]]);
  });
});

it("a draft from last night that is not called missed yet is still here", () => {
  expect(days([post({ id: 1, local_date: "2027-01-03", local_time: "23:50" })], TZ, TODAY).map((d) => d.date)).toEqual(["2027-01-03"]);
});

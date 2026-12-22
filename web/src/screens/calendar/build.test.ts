import { describe, expect, it } from "vitest";
import { addMonths, byDay, campaignBands, daysMap, listGroups, monthDays, nowIndex, onCalendar, unscheduled, weekDays } from "./build";
import { NOW, post } from "./fixtures";

const tz = "Asia/Kolkata";
describe("week and month", () => {
  it("runs Monday to Sunday", () => expect([weekDays("2027-01-10")[0], weekDays("2027-01-10")[6]]).toEqual(["2027-01-04", "2027-01-10"]));
  it("covers whole weeks of the month", () => {
    const d = monthDays("2027-01-15");
    expect([d[0], d.at(-1), d.length]).toEqual(["2026-12-28", "2027-01-31", 35]);
    expect(monthDays("2027-02-01")).toHaveLength(28);
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-01");
  });
  it("orders a day by time, in the project's days", () => {
    const map = daysMap([post({ id: 1, local_time: "22:00" }), post({ id: 2, local_time: "08:00" }), post({ id: 3, tz: "America/New_York", local_date: "2027-01-04", local_time: "20:00" })], tz);
    expect(map.get("2027-01-05")!.map((p) => p.id)).toEqual([3, 2, 1]); // 20:00 in New York is 06:30 here
  });
  it("leaves options and set aside posts out, and fills the tray", () => {
    const posts = [post({ id: 1, state: "idea" }), post({ id: 2, state: "skipped" }), post({ id: 3, local_date: null, local_time: null }), post({ id: 4, platform: "x" })];
    expect(onCalendar(posts).map((p) => p.id)).toEqual([3, 4]);
    expect(onCalendar(posts, "x").map((p) => p.id)).toEqual([4]);
    expect(unscheduled(onCalendar(posts), tz).map((p) => p.id)).toEqual([3]);
  });
  it("lists upcoming then posted, newest posted first", () => {
    const g = listGroups([post({ id: 1, status: "published", local_date: null, local_time: null, published_at: "2027-01-01T00:00:00Z" }), post({ id: 2, status: "published", published_at: "2027-01-03T00:00:00Z" }), post({ id: 3 })], tz);
    expect([g.upcoming.map((p) => p.id), g.posted.map((p) => p.id), g.waiting]).toEqual([[3], [2, 1], []]);
  });
  it("groups a list by day, keeping its order", () => {
    const groups = byDay([post({ id: 1, local_time: "08:00" }), post({ id: 2, local_time: "09:00" }), post({ id: 3, local_date: "2027-01-07" })], tz);
    expect(groups.map(([d, l]) => [d, l.map((p) => p.id)])).toEqual([["2027-01-05", [1, 2]], ["2027-01-07", [3]]]);
  });
  it("draws a campaign from its first to its last day, clipped to the week", () => {
    const s = [{ id: 7, name: "Launch", notes: "", created: "", updated: "" }];
    const posts = [post({ sequence_id: 7, local_date: "2027-01-01" }), post({ sequence_id: 7, local_date: "2027-01-06" })];
    expect(campaignBands(posts, s, weekDays("2027-01-05"), tz)).toEqual([{ id: 7, name: "Launch", from: 0, to: 2 }]);
    expect(campaignBands(posts, s, weekDays("2027-02-05"), tz)).toEqual([]);
  });
  it("finds where now falls", () => expect(nowIndex([post({ local_date: "2027-01-04", local_time: "09:00" }), post({ local_date: "2027-01-04", local_time: "18:00" })], NOW)).toBe(1));
});

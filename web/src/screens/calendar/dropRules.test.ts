import { describe, expect, it } from "vitest";
import type { PartId } from "@/lib/dayparts";
import { dayOf, nextDayPlan, nudge, partIdOf, planAt, planDrop, shiftDays, slotOver, usualTime } from "./dropRules";
import { NOW, post } from "./fixtures";

const ctx = { projectTz: "Asia/Kolkata", now: NOW };
const day = (d: string, part?: PartId) => ({ kind: "day" as const, day: d, part });

describe("drop rules", () => {
  it("keeps the clock time on another day", () => expect(planDrop(post(), day("2027-01-07", "evening"), ctx)).toMatchObject({ kind: "move", local_date: "2027-01-07", local_time: "21:30", label: expect.stringContaining("21:30") }));
  it("refuses past days and posted posts", () => {
    expect(planDrop(post(), day("2027-01-03"), ctx)).toEqual({ kind: "no", reason: "That day has passed" });
    expect(planDrop(post({ status: "published" }), day("2027-01-07"), ctx).kind).toBe("no");
    expect(planDrop(post({ status: "published" }), { kind: "tray" }, ctx).kind).toBe("no");
  });
  it("refuses a time that has gone by today", () => expect(planDrop(post({ local_time: "09:00" }), day("2027-01-04"), ctx)).toEqual({ kind: "no", reason: "09:00 has already passed" }));
  it("does nothing on the same day, but copies with Alt", () => {
    expect(planDrop(post(), day("2027-01-05"), ctx).kind).toBe("noop");
    expect(planDrop(post(), day("2027-01-05"), ctx, true).kind).toBe("copy");
    expect(planDrop(post({ status: "published" }), day("2027-01-06"), ctx, true).kind).toBe("copy");
  });
  it("goes to the tray, and asks for a time on the way out", () => {
    expect(planDrop(post(), { kind: "tray" }, ctx)).toEqual({ kind: "tray", copy: false });
    const waiting = post({ local_date: null, local_time: null });
    expect(planDrop(waiting, { kind: "tray" }, ctx).kind).toBe("noop");
    expect(planDrop(waiting, day("2027-01-06"), ctx)).toEqual({ kind: "ask", day: "2027-01-06", copy: false });
  });
});

describe("parts of the day", () => {
  it("takes the part's usual time when dropped in another part, on any day", () => {
    expect(planDrop(post(), day("2027-01-07", "morning"), ctx)).toMatchObject({ kind: "move", local_date: "2027-01-07", local_time: "08:45" });
    expect(planDrop(post(), day("2027-01-05", "midday"), ctx)).toMatchObject({ kind: "move", local_time: "12:30" });
    expect(planDrop(post(), day("2027-01-05", "evening"), ctx).kind).toBe("noop");
    expect(planDrop(post({ status: "published" }), day("2027-01-05", "night"), ctx, true)).toMatchObject({ kind: "copy", local_time: "22:30" });
  });
  it("refuses a part that has gone by, and keeps a tray post's part for the question", () => {
    // it is 11:30 on 4 Jan in Kolkata
    expect(planDrop(post(), day("2027-01-04", "morning"), ctx)).toEqual({ kind: "no", reason: "08:45 has already passed" });
    const waiting = post({ local_date: null, local_time: null });
    expect(planDrop(waiting, day("2027-01-04", "morning"), ctx)).toEqual({ kind: "no", reason: "That time has passed" });
    expect(planDrop(waiting, day("2027-01-04", "late"), ctx)).toEqual({ kind: "ask", day: "2027-01-04", copy: false, part: "late" });
    expect([slotOver("2027-01-04", "morning", ctx), slotOver("2027-01-04", "midday", ctx), slotOver("2027-01-04", "night", ctx), slotOver("2027-01-03", "night", ctx)]).toEqual([true, false, false, true]);
  });
  it("sorts a post into the project's part and writes the new time in its own zone", () => {
    const ny = post({ tz: "America/New_York", local_date: "2027-01-05", local_time: "20:00" }); // 06:30 on the 6th in Kolkata
    expect(partIdOf(ny, "Asia/Kolkata")).toBe("morning");
    expect(planDrop(ny, day("2027-01-08", "late"), ctx)).toMatchObject({ kind: "move", local_date: "2027-01-08", local_time: "06:30" }); // 17:00 in Kolkata
  });
});

describe("another zone and clock changes", () => {
  const ny = post({ tz: "America/New_York", local_date: "2027-01-05", local_time: "20:00" });
  it("puts the post on the project's day and moves it by project days", () => {
    expect(dayOf(ny, "Asia/Kolkata")).toBe("2027-01-06");
    const plan = planDrop(ny, day("2027-01-08"), ctx);
    expect(plan).toMatchObject({ kind: "move", local_date: "2027-01-07", local_time: "20:00" });
    expect(plan).toHaveProperty("label", expect.stringContaining("New York"));
  });
  const before = { projectTz: "America/New_York", now: Date.parse("2027-03-01T00:00:00Z") };
  it("keeps the clock time across the spring change", () => {
    const p = post({ tz: "America/New_York", local_date: "2027-03-13", local_time: "09:00" });
    const plan = shiftDays(p, 1, before);
    expect(plan).toMatchObject({ local_date: "2027-03-14", local_time: "09:00", ms: Date.parse("2027-03-14T13:00:00Z") });
  });
  it("refuses a time the clocks skip", () => {
    const p = post({ tz: "America/New_York", local_date: "2027-03-13", local_time: "02:30" });
    expect(planDrop(p, day("2027-03-14"), before)).toMatchObject({ kind: "no", reason: expect.stringContaining("clocks change") });
  });
  it("nudges over the skipped hour", () => {
    const p = post({ tz: "America/New_York", local_date: "2027-03-14", local_time: "01:30" });
    expect(nudge(p, 30, before)).toMatchObject({ local_time: "03:00" });
  });
  it("nudges through the repeated hour without going backwards", () => {
    const p = post({ tz: "America/New_York", local_date: "2027-11-07", local_time: "01:30" });
    expect(nudge(p, 30, before)).toMatchObject({ local_time: "02:00" });
  });
});

describe("menu and key moves", () => {
  it("moves a day either way and half an hour across midnight", () => {
    expect(shiftDays(post(), -1, ctx)).toMatchObject({ local_date: "2027-01-04" });
    expect(nudge(post({ local_time: "23:45" }), 30, ctx)).toMatchObject({ local_date: "2027-01-06", local_time: "00:15" });
    expect(nudge(post(), -30, ctx)).toMatchObject({ local_time: "21:00" });
  });
  it("same time tomorrow means tomorrow at the earliest", () => {
    expect(nextDayPlan(post(), ctx)).toMatchObject({ local_date: "2027-01-06" });
    expect(nextDayPlan(post({ local_date: "2027-01-01" }), ctx)).toMatchObject({ local_date: "2027-01-05" });
  });
  it("needs a day and a time", () => expect(planAt(post(), "", "", ctx).kind).toBe("no"));
  it("suggests the usual time from past posts, else 09:00", () => {
    const old = (id: number, t: string, d: string) => post({ id, local_date: d, local_time: t });
    expect(usualTime([old(1, "10:00", "2027-01-01"), old(2, "10:00", "2027-01-02"), old(3, "18:00", "2027-01-03"), old(4, "07:00", "2027-02-01")], "linkedin", NOW)).toBe("10:00");
    expect(usualTime([{ ...old(1, "10:00", "2027-01-01"), status: "idea" }], "linkedin", NOW)).toBe("09:00");
    expect(usualTime([old(1, "10:00", "2027-01-01")], "x", NOW)).toBe("09:00");
  });
});

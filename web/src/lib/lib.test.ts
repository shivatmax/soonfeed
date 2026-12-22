import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addDays, age, dayDiff, wallToMs, weekStart } from "./time";
import { xCount, xFits } from "./xcount";

const cases: { text: string; count: number }[] = JSON.parse(readFileSync("../tests/x_count_cases.json", "utf8"));
describe("X counting", () => {
  it.each(cases)("agrees with the server for $text", ({ text, count }) => expect(xCount(text)).toBe(count));
  it("says where the limit falls", () => { expect(xFits("👍".repeat(141))).toBe(280); expect(xFits("ok")).toBe(2); });
});
describe("time", () => {
  const iso = (d: string, t: string, z: string) => { const ms = wallToMs(d, t, z); return ms === null ? null : new Date(ms).toISOString(); };
  it("matches the server", () => {
    expect(iso("2030-01-08", "21:30", "Asia/Kolkata")).toBe("2030-01-08T16:00:00.000Z");
    expect(iso("2027-03-14", "02:30", "America/New_York")).toBeNull();
    expect(iso("2027-03-14", "03:30", "America/New_York")).toBe("2027-03-14T07:30:00.000Z");
    expect(iso("2027-11-07", "01:30", "America/New_York")).toBe("2027-11-07T05:30:00.000Z");
    expect(iso("nope", "01:30", "UTC")).toBeNull();
  });
  it("counts days without clock trouble", () => { expect(addDays("2027-03-13", 2)).toBe("2027-03-15"); expect(dayDiff("2026-12-31", "2027-01-05")).toBe(5); expect(weekStart("2027-01-10")).toBe("2027-01-04"); });
  it("writes an old post's date in the project's zone", () => { const t = Date.parse("2026-12-13T19:20:00Z"); expect(age(t, t + 9 * 864e5, "x", "America/Los_Angeles")).toBe("Dec 13"); expect(age(t, t + 9 * 864e5, "x", "Asia/Kolkata")).toBe("Dec 14"); });
  it("prints ages like the sites", () => { const t = Date.UTC(2027, 0, 5); expect([0, 5, 120, 2880].map((m) => age(t, t + m * 6e4, "x"))).toEqual(["now", "5m", "2h", "2d"]); expect(age(t, t + 15 * 864e5, "linkedin")).toBe("2w"); });
});

import { describe, expect, it } from "vitest";
import { arches, detail, hourFinder, ribbonPaint } from "./art";
import { DAY } from "./window";

const H = DAY / 24, T = Date.parse("2026-01-08T00:00:00Z");

describe("art", () => {
  it("finds the hour of day from the midnights, over a short day too", () => {
    const at = hourFinder([T, T + DAY, T + 2 * DAY - H]);
    expect([at(T), at(T + 6 * H), at(T + DAY + 18.5 * H), at(T + 2 * DAY - H + 2 * H)]).toEqual([0, 6, 18.5, 2]);
  });
  it("draws fewer arches as days get thinner", () => {
    expect([detail(140, 10), detail(65, 21), detail(30, 21)]).toEqual(["full", "day", "none"]);
  });
  it("splits the path into one day arch and two halves of night", () => {
    const p = arches({ start: T, end: T + DAY - H / 3 }, (ms) => (ms - T) / H, 100, 50, hourFinder([T, T + DAY]));
    expect(p.day.match(/M/g)).toHaveLength(1);
    expect(p.night.match(/M/g)).toHaveLength(2);
    expect(p.day).toContain("12.0 50.0"); // noon is the top
  });
  it("paints hours when there is room and days when there is not", () => {
    const view = { start: T, end: T + 4 * DAY }, hour = hourFinder([T]);
    expect(ribbonPaint(view, 400, [], hour).split("%, #").length).toBeGreaterThan(40);
    expect(ribbonPaint(view, 40, [T + DAY, T + 2 * DAY, T + 3 * DAY], hour).split("%, #")).toHaveLength(4);
  });
});

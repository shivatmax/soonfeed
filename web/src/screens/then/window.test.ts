import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { throttle } from "./live";
import { DAY, MIN, dayTicks, fullRange, keyTarget, nameFits, neighbour, snap, stopsOf, valueText, viewOf } from "./window";

const now = Date.parse("2026-01-08T12:00:00Z");

describe("window", () => {
  it("runs from 3 days before now to 2 days after the last post", () => {
    expect(fullRange([now - 20 * DAY, now + 20 * DAY], now, now, false)).toEqual({ start: now - 3 * DAY, end: now + 22 * DAY });
  });
  it("is never shorter than 10 days", () => {
    const r = fullRange([], now, now, false);
    expect(r.end - r.start).toBe(10 * DAY);
  });
  it("reaches back to old posts when zoomed out, and takes in a far moment", () => {
    expect(fullRange([now - 20 * DAY], now, now, true).start).toBe(now - 21 * DAY);
    expect(fullRange([], now, now - 30 * DAY, false).start).toBe(now - 30 * DAY);
    expect(fullRange([], now, now + 30 * DAY, false).end).toBe(now + 30 * DAY);
  });
  it("shows a slice, keeps it while the moment stays inside, moves when it leaves", () => {
    const full = { start: now - 3 * DAY, end: now + 60 * DAY };
    const v = viewOf(full, 21 * DAY, now, full.start);
    expect(v).toEqual({ start: full.start, end: full.start + 21 * DAY });
    expect(viewOf(full, 21 * DAY, now + 10 * DAY, v.start)).toEqual(v);
    const far = viewOf(full, 21 * DAY, now + 40 * DAY, v.start);
    expect(far.start).toBeLessThanOrEqual(now + 40 * DAY);
    expect(far.end).toBeGreaterThanOrEqual(now + 40 * DAY);
    expect(viewOf(full, 500 * DAY, now, full.start)).toEqual(full);
  });
});

it("a day's name is shown only where it fits whole", () => {
  const view = { start: 0, end: 10 * DAY };
  expect([0, 0.05, 0.2, 5, 9.8, 9.95, 10].map((d) => nameFits(d * DAY, view, 1000))).toEqual([false, false, true, true, true, false, false]);
  // half a name is up to 24 px: 12 inside the bar and 12 in the free space beside it, so the row must not clip
  expect(readFileSync("src/screens/then/then.css", "utf8").match(/^\.then-days \{.*$/m)![0]).toMatch(/margin-inline: 12px(?!.*overflow)/);
});

describe("snapping and stops", () => {
  const stop = now + 90 * MIN;
  it("snaps within 8 px, else rests on 5 minutes", () => {
    const perPx = 10 * MIN;
    expect(snap(stop + 70 * MIN, [stop], perPx)).toBe(stop);
    expect(snap(stop + 92 * MIN, [stop], perPx)).toBe(stop + 90 * MIN);
  });
  it("rounds a stop up to the minute so the post is out there", () => {
    expect(stopsOf([now + 30_500, now + MIN])).toEqual([now + MIN]);
  });
  it("finds the previous and next post", () => {
    expect(neighbour([now - MIN, now, now + MIN], now, 1)).toBe(now + MIN);
    expect(neighbour([now - MIN, now, now + MIN], now, -1)).toBe(now - MIN);
    expect(neighbour([now], now, 1)).toBeNull();
  });
  it("answers the keys", () => {
    const view = { start: now - DAY, end: now + DAY }, stops = [now - 60 * MIN, now + 60 * MIN];
    const k = (key: string, shift = false) => keyTarget(key, shift, now, stops, view);
    expect([k("ArrowRight"), k("ArrowLeft"), k("ArrowUp"), k("ArrowDown")]).toEqual([now + 15 * MIN, now - 15 * MIN, now + 15 * MIN, now - 15 * MIN]);
    expect([k("ArrowRight", true), k("ArrowLeft", true)]).toEqual([now + DAY, now - DAY]);
    expect([k("PageUp"), k("PageDown"), k("Home"), k("End"), k("a")]).toEqual([stops[0], stops[1], view.start, view.end, null]);
  });
  it("says the moment in words, in the project's zone", () => {
    expect(valueText(Date.parse("2027-01-08T16:00:00Z"), "Asia/Kolkata")).toBe("Friday 8 January, 21:30");
  });
  it("marks each local midnight", () => {
    expect(dayTicks({ start: now, end: now + 2 * DAY }, "Asia/Kolkata").map((t) => [t.date, new Date(t.ms).toISOString()])).toEqual([["2026-01-09", "2026-01-08T18:30:00.000Z"], ["2026-01-10", "2026-01-09T18:30:00.000Z"]]);
  });
});

describe("address throttle", () => {
  afterEach(() => vi.useRealTimers());
  it("writes at once, then at most once per gap, ending on the last value", () => {
    vi.useFakeTimers();
    const fn = vi.fn(), t = throttle(fn, 350);
    for (let i = 1; i <= 60; i++) { t.run(i); vi.advanceTimersByTime(16); }
    vi.advanceTimersByTime(1000);
    expect(fn.mock.calls.length).toBeLessThanOrEqual(4);
    expect(fn.mock.calls[0]).toEqual([1]);
    expect(fn.mock.lastCall).toEqual([60]);
  });
  it("drops what is waiting when cancelled", () => {
    vi.useFakeTimers();
    const fn = vi.fn(), t = throttle(fn, 350);
    t.run(1); t.run(2); t.cancel(); vi.advanceTimersByTime(1000);
    expect(fn.mock.calls).toEqual([[1]]);
  });
});

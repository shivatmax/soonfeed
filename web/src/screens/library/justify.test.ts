import { describe, expect, it } from "vitest";
import { justify, neighbour, ratioOf } from "./justify";

describe("justified rows", () => {
  const ratios = [1.78, 1, 0.56, 1.33, 1.91, 1, 0.8];
  const rows = justify(ratios, 1000, 200, 8);
  it("fills every full row exactly and keeps every shape", () => {
    for (const row of rows.slice(0, -1)) expect(row.reduce((s, p) => s + p.width, 0) + 8 * (row.length - 1)).toBeCloseTo(1000, 6);
    for (const p of rows.flat()) expect(p.width / p.height).toBeCloseTo(ratios[p.index]!, 6);
    expect(rows.flat().map((p) => p.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
  it("does not stretch the last row", () => {
    expect(justify([1], 1000, 200, 8)[0]![0]).toMatchObject({ width: 200, height: 200 });
  });
  it("shrinks one very wide picture to the width", () => {
    expect(justify([3], 300, 200, 8)[0]![0]).toMatchObject({ width: 300, height: 100 });
  });
  it("draws nothing before the width is known", () => expect(justify([1, 1], 0, 200, 8)).toEqual([]));
  it("letterboxes extremes and guesses unknown shapes", () => {
    expect(ratioOf({ kind: "image", width: 4000, height: 100 })).toBe(3);
    expect(ratioOf({ kind: "video", width: null, height: null })).toBeCloseTo(16 / 9);
    expect(ratioOf({ kind: "pdf", width: null, height: null })).toBe(0.77);
  });
  it("moves by arrows, down to the nearest tile", () => {
    const g = justify([1, 1, 1, 1, 1, 1], 320, 100, 10);
    expect(g.map((r) => r.length)).toEqual([3, 3]);
    expect(neighbour(g, 1, "ArrowDown", 10)).toBe(4);
    expect(neighbour(g, 4, "ArrowUp", 10)).toBe(1);
    expect(neighbour(g, 0, "ArrowLeft", 10)).toBe(0);
    expect(neighbour(g, 5, "ArrowRight", 10)).toBe(5);
    expect(neighbour(g, 0, "ArrowUp", 10)).toBe(0);
  });
});

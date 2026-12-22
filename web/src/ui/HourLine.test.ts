import { expect, it } from "vitest";
import { placeCards } from "./HourLine";

it("never overlaps cards and keeps them inside", () => {
  for (const xs of [[0, 230, 900], [0], [780, 995], [100, 450, 700]]) {
    const got = placeCards(xs, 1000, 200)!;
    got.forEach((l, i) => { expect(l).toBeGreaterThanOrEqual(0); expect(l + 200).toBeLessThanOrEqual(1000.5); if (i) expect(l - got[i - 1]!).toBeGreaterThanOrEqual(212); expect(xs[i]! - l).toBeGreaterThanOrEqual(0); expect(xs[i]! - l).toBeLessThanOrEqual(200); });
  }
});
it("says no when the cards cannot fit near their hours", () => {
  expect(placeCards([0, 10, 20, 30, 40, 50], 1000, 200)).toBeNull();
  expect(placeCards([990, 995], 1000, 200)).toBeNull(); // one would not touch its minute
});

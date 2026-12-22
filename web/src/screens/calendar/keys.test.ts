import { describe, expect, it } from "vitest";
import { type Columns, nextFocus } from "./keys";

const cols: Columns = [[[1], [2]], [[], []], [[3, 4], []], [[], [5]]];
describe("arrow keys", () => {
  it("goes up and down a day, across lanes", () => { expect(nextFocus(cols, 1, "ArrowDown")).toBe(2); expect(nextFocus(cols, 2, "ArrowUp")).toBe(1); expect(nextFocus(cols, 1, "ArrowUp")).toBeNull(); });
  it("goes left and right in the same lane, skipping empty days", () => { expect(nextFocus(cols, 1, "ArrowRight")).toBe(3); expect(nextFocus(cols, 2, "ArrowRight")).toBe(5); expect(nextFocus(cols, 4, "ArrowLeft")).toBe(1); });
  it("stops at the edges", () => { expect(nextFocus(cols, 5, "ArrowRight")).toBeNull(); expect(nextFocus(cols, 1, "ArrowLeft")).toBeNull(); expect(nextFocus(cols, 9, "ArrowLeft")).toBeNull(); });
});

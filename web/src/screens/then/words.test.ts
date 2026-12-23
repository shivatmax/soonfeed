import { describe, expect, it } from "vitest";
import { headline, lead } from "./words";

const now = Date.parse("2026-01-08T12:00:00Z"), H = 3_600_000;

describe("heading words", () => {
  it("names the moment, or says it is now", () => {
    expect(headline(now, now, "UTC")).toBe("Your feed, right now");
    expect(headline(now + 24 * H, now, "UTC")).toBe("Fri 9 Jan, 12:00");
  });
  it("says how far and how many new posts", () => {
    expect(lead(now + 15 * H, now, 1)).toMatch(/^15 h from now, with 1 new post out by then\./);
    expect(lead(now + 72 * H, now, 0)).toMatch(/^3 days from now, with no new posts/);
    expect(lead(now - 2 * H, now, 0)).toMatch(/^2 h ago/);
  });
});

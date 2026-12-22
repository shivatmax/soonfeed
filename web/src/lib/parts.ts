import type { Part } from "./types";

/** Minutes from the post to each of its parts. A delay counts from the part above, so they add up. */
export function minutesIn(parts: readonly Pick<Part, "delay_min">[]): number[] {
  let sum = 0;
  return parts.map((p) => (sum += p.delay_min));
}

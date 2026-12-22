/** The drawing's maths: the hour under any moment, the arches the sun rides and the paint on the ribbon. Pure. */
import { height, hourColour, paintHours } from "@/lib/sky";
import { DAY, type Range } from "./window";

const HOUR = DAY / 24;

/** Hour of the day (0 to 24) at a moment, from the local midnights around it. No time zone calls, so it is cheap while dragging. */
export function hourFinder(midnights: number[]): (ms: number) => number {
  const first = midnights[0] ?? 0;
  return (ms) => {
    let i = Math.min(Math.max(Math.floor((ms - first) / DAY), 0), Math.max(midnights.length - 1, 0));
    while (i > 0 && midnights[i]! > ms) i--;
    while (i < midnights.length - 1 && midnights[i + 1]! <= ms) i++;
    return Math.min(24, Math.max(0, (ms - (midnights[i] ?? first)) / HOUR));
  };
}

/** How much to draw: both arches for up to two weeks with room, then only the day ones, then none (never noise). */
export const detail = (pxPerDay: number, days: number): "full" | "day" | "none" => (pxPerDay >= 55 && days <= 14 ? "full" : pxPerDay >= 40 ? "day" : "none");

/** The sun's path by day (06 to 18) and the moon's by night, as two SVG paths. */
export function arches({ start, end }: Range, x: (ms: number) => number, base: number, amp: number, hourAt: (ms: number) => number) {
  const out = { day: "", night: "" }, step = HOUR / 3;
  let was: "day" | "night" | null = null, last = "";
  for (let ms = Math.floor(start / step) * step; ms <= end + step; ms += step) {
    const h = hourAt(ms), now = h >= 6 && h < 18 ? "day" : "night", point = `${x(ms).toFixed(1)} ${(base - amp * height(h)).toFixed(1)}`;
    if (now === was) out[now] += `L${point}`;
    else { if (was) out[was] += `L${point}`; out[now] += `M${last || point}L${point}`; }
    was = now;
    last = point;
  }
  return out;
}

/**
 * The ribbon under the hills: every hour in its colour. When days get too thin for that, one slab per day;
 * thinner still, one per month. `marks` are the local midnights (or month starts) inside the view.
 */
export function ribbonPaint(view: Range, width: number, marks: number[], hourAt: (ms: number) => number): string {
  const len = view.end - view.start, perDay = width / (len / DAY);
  if (perDay >= 30) return paintHours((f) => hourAt(view.start + f * len), Math.min(width / 3, (len / HOUR) * 1.5));
  // a bright day and a dark night for each date; or one slab per mark, taking turns
  const halves = perDay >= 12, cuts = halves ? marks.flatMap((m) => [m - 18 * HOUR, m - 6 * HOUR, m + 6 * HOUR, m + 18 * HOUR]) : marks;
  const edges = [view.start, ...[...new Set(cuts)].sort((a, b) => a - b).filter((m) => m > view.start && m < view.end), view.end];
  const at = (ms: number) => `${(((ms - view.start) / len) * 100).toFixed(2)}%`;
  const colour = (i: number) => { const h = hourAt((edges[i]! + edges[i + 1]!) / 2); return hourColour(halves ? (h >= 6 && h < 18 ? 12.5 : 0) : i % 2 ? 16.7 : 12.5); };
  return `linear-gradient(to right, ${edges.slice(1).map((to, i) => `${colour(i)} ${at(edges[i]!)} ${at(to)}`).join(", ")})`;
}

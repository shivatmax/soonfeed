/** The scrubber's maths: which stretch of time it shows, where it snaps, what the keys do. */
import { addDays, localDate, localTime, wallToMs } from "@/lib/time";

export const MIN = 60_000, DAY = 864e5;
export interface Range { start: number; end: number }

export const toMinute = (ms: number) => Math.round(ms / MIN) * MIN;
/** Unique, sorted, and rounded up so a post is already out when you land on it. */
export const stopsOf = (times: number[]) => [...new Set(times.map((t) => Math.ceil(t / MIN) * MIN))].sort((a, b) => a - b);

/** From 3 days before now to 2 days after the last post, 10 days at least, always holding the shown moment. `back` also reaches old posts. */
export function fullRange(times: number[], now: number, atMs: number, back: boolean): Range {
  const first = back && times.length ? Math.min(...times) - DAY : Infinity;
  const start = Math.min(now - 3 * DAY, first, atMs);
  const end = Math.max(start + 10 * DAY, ...times.map((t) => t + 2 * DAY), atMs);
  return { start, end };
}

/** A slice of at most `span`; stays put while the moment is inside it. */
export function viewOf(full: Range, span: number, atMs: number, prevStart: number): Range {
  const len = Math.min(span, full.end - full.start);
  const clamp = (s: number) => Math.min(Math.max(s, full.start), full.end - len);
  let start = clamp(prevStart);
  if (atMs < start || atMs > start + len) start = clamp(atMs - len * 0.35);
  return { start, end: start + len };
}

/** Gently: a post within `px` pixels wins, else the nearest 5 minutes. */
export function snap(ms: number, stops: number[], msPerPx: number, px = 8): number {
  let best: number | null = null;
  for (const s of stops) if (Math.abs(s - ms) <= px * msPerPx && (best === null || Math.abs(s - ms) < Math.abs(best - ms))) best = s;
  return best ?? Math.round(ms / (5 * MIN)) * 5 * MIN;
}

export function neighbour(stops: number[], atMs: number, step: 1 | -1): number | null {
  return (step > 0 ? stops.find((s) => s > atMs) : stops.findLast((s) => s < atMs)) ?? null;
}

export function keyTarget(key: string, shift: boolean, atMs: number, stops: number[], view: Range): number | null {
  const dir = key === "ArrowRight" || key === "ArrowUp" ? 1 : key === "ArrowLeft" || key === "ArrowDown" ? -1 : 0;
  if (dir) return atMs + dir * (shift ? DAY : 15 * MIN);
  if (key === "PageUp") return neighbour(stops, atMs, -1);
  if (key === "PageDown") return neighbour(stops, atMs, 1);
  if (key === "Home") return view.start;
  if (key === "End") return view.end;
  return null;
}

/** "Friday 8 January, 21:30" */
export function valueText(ms: number, tz: string): string {
  const d = Date.parse(`${localDate(ms, tz)}T00:00:00Z`);
  const say = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(d);
  return `${say({ weekday: "long" })} ${say({ day: "numeric", month: "long" })}, ${localTime(ms, tz)}`;
}

/** Each local midnight inside the view. A few zones skip midnight; 01:00 stands in. */
export function dayTicks(view: Range, tz: string): { date: string; ms: number }[] {
  const out: { date: string; ms: number }[] = [];
  for (let date = localDate(view.start, tz); ; date = addDays(date, 1)) {
    const ms = wallToMs(date, "00:00", tz) ?? wallToMs(date, "01:00", tz);
    if (ms === null) continue;
    if (ms > view.end) return out;
    if (ms >= view.start) out.push({ date, ms });
  }
}

/** Whether a day's name, about 48 px wide, fits whole under the bar, which leaves 12 px free at each end. */
export const nameFits = (ms: number, view: Range, width: number) => {
  const x = ((ms - view.start) / (view.end - view.start)) * width;
  return x >= 12 && x <= width - 12;
};

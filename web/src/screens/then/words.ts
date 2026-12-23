/** What the heading says about the moment on screen. */
import { fmtDay, localDate, localTime } from "@/lib/time";
import { inWords } from "./feed";

const NEAR = 60_000;

/** "Fri 18 Dec, 12:00", or that it is now. */
export const headline = (atMs: number, now: number, tz: string) => (Math.abs(atMs - now) < NEAR ? "Your feed, right now" : `${fmtDay(localDate(atMs, tz))}, ${localTime(atMs, tz)}`);

/** How far from now, and how many planned posts are out by then. */
export function lead(atMs: number, now: number, fresh: number): string {
  if (Math.abs(atMs - now) < NEAR) return "Slide to any day ahead to see planned posts as if they are out. Nothing here posts anything.";
  const far = inWords(Math.abs(atMs - now)).slice(3);
  if (atMs < now) return `${far} ago. You are looking back. Read only.`;
  return `${far} from now, with ${fresh ? `${fresh} new ${fresh === 1 ? "post" : "posts"}` : "no new posts"} out by then. Planned posts are shown as if posted. Read only.`;
}

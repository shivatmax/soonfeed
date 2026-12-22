/** A campaign's shape at a glance: one column per day, one block per post in the colour of its hour. */
import { hourColour } from "@/lib/sky";
import { fmtWeekday } from "@/lib/time";
import type { Platform } from "@/lib/types";
import { Icon, PlatformMark } from "@/ui";

export interface Block { day: number; hour: number; platform: Platform; mark?: "ready" | "needs" }
/** Past this many days only the days with posts get a column. */
const EVERY = 14;

export function Strip({ blocks, label, date }: { blocks: Block[]; label: string; /** The date of day 0..n, to name the columns. */ date?: (day: number) => string }) {
  const last = Math.max(0, ...blocks.map((b) => b.day));
  const cols = last < EVERY ? Array.from({ length: last + 1 }, (_, i) => i) : [...new Set(blocks.map((b) => b.day))].sort((a, b) => a - b);
  return (
    <span className={`camp-strip ${date ? "" : "small-strip"} ${cols.length > 7 ? "tight" : ""}`} role="img" aria-label={label}>
      {cols.map((day) => {
        const there = blocks.filter((b) => b.day === day).sort((a, b) => a.hour - b.hour);
        return (
          <span key={day} className="camp-col-day">
            <span className="camp-blocks">
              {there.slice(0, 3).map((b, i) => (
                <i key={i} className="camp-block" style={{ background: hourColour(b.hour) }}>
                  <PlatformMark platform={b.platform} size={date ? 20 : 14} />
                  {date && b.mark && <span className={`camp-tag ${b.mark}`}><Icon name={b.mark === "ready" ? "check" : "you"} size={13} /></span>}
                </i>
              ))}
              {there.length > 3 && <b className="camp-over-n">+{there.length - 3}</b>}
              {!there.length && <i className="camp-rest" />}
            </span>
            {date && <span className="camp-date">{fmtWeekday(date(day))} <time>{Number(date(day).slice(8))}</time></span>}
          </span>
        );
      })}
    </span>
  );
}

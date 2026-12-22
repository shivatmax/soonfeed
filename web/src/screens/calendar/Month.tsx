import { hourColour } from "@/lib/sky";
import { fmtDay, fmtDayLong, fmtWeekday } from "@/lib/time";
import type { Post } from "@/lib/types";
import { daysMap, monthDays } from "./build";
import { DropCell, Mini } from "./Card";
import { postHour } from "./dropRules";

export function Month({ anchor, posts, tz, today, phone, openDay, openPost }: {
  anchor: string; posts: Post[]; tz: string; today: string; phone: boolean; openDay: (day: string) => void; openPost: (p: Post) => void;
}) {
  const map = daysMap(posts, tz), days = monthDays(anchor);
  return (
    <div className="cal-month">
      {days.slice(0, 7).map((d) => <span key={d} className="cal-monthhead" aria-hidden="true">{fmtWeekday(d)}</span>)}
      {days.map((d) => {
        const list = map.get(d) ?? [], n = Number(d.slice(8));
        const label = `${fmtDayLong(d)}, ${list.length} ${list.length === 1 ? "post" : "posts"}`;
        const cls = `cal-mcell ${d < today ? "cal-past" : ""} ${d === today ? "cal-today" : ""} ${d.slice(0, 7) === anchor.slice(0, 7) ? "" : "cal-other"}`;
        if (phone) return (
          <button type="button" key={d} className={cls} onClick={() => openDay(d)} aria-label={label}>
            <span className="cal-num">{n}</span>
            <span className="cal-bars" aria-hidden="true">{list.slice(0, 4).map((p) => <span key={p.id} className="cal-bar" style={{ background: hourColour(postHour(p, tz)) }} />)}</span>
          </button>
        );
        return (
          <DropCell key={d} target={{ kind: "day", day: d }} className={cls}>
            <button type="button" className="cal-num" onClick={() => openDay(d)} aria-label={`Open ${label}`}>{n}</button>
            <ul aria-label={fmtDay(d)}>{list.slice(0, 3).map((p) => <Mini key={p.id} post={p} tz={tz} onOpen={() => openPost(p)} />)}</ul>
            {list.length > 3 && <button type="button" className="cal-more" onClick={() => openDay(d)}>+{list.length - 3} more</button>}
          </DropCell>
        );
      })}
    </div>
  );
}

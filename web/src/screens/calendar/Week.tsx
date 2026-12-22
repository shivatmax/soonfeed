/**
 * The week as a flag: each part of the day is a stripe of its own colour, and posts sit in their part. Wide screens have the days
 * across, a tablet has them down the side, a phone shows one chosen day.
 */
import { type CSSProperties, useContext } from "react";
import { Link } from "react-router";
import { type DayPart, PARTS } from "@/lib/sky";
import { SITE } from "@/lib/states";
import { fmtDay, fmtDayLong, fmtDayMonth, fmtWeekday, localDate, localTime } from "@/lib/time";
import type { Platform, Post, Sequence } from "@/lib/types";
import { Icon, Menu, PlatformMark } from "@/ui";
import { campaignBands, daysMap, nowIndex } from "./build";
import { Card, Drag, DropCell } from "./Card";
import { partIdOf, slotOver } from "./dropRules";

const PLATFORMS: Platform[] = ["linkedin", "x"];
export const partColours = (p: DayPart) => ({ "--c": `var(--part-${p.id})`, "--on": `var(--on-part-${p.id})` }) as CSSProperties;

interface Shared { posts: Post[]; hints: Map<number, string[]>; tz: string; now: number; today: string; only: Platform | null; add: (day: string, part: DayPart, platform: Platform) => void }

/** Start a post in this slot. With both platforms showing, it asks which. */
function Add({ day, part, only, add, word }: { day: string; part: DayPart; only: Platform | null; add: Shared["add"]; word?: boolean }) {
  const label = `Add a ${only ? `${SITE[only]} ` : ""}post on ${fmtDay(day)}, ${part.name.toLowerCase()}`;
  const face = <><Icon name="plus" size={18} />{word && "Add"}</>;
  const cls = word ? "cal-add cal-addword" : "cal-add";
  if (only) return <button type="button" className={cls} onClick={() => add(day, part, only)} aria-label={label}>{face}</button>;
  return (
    <Menu label={label} className={cls} trigger={face}>
      {PLATFORMS.map((p) => <button type="button" role="menuitem" key={p} onClick={() => add(day, part, p)}><PlatformMark platform={p} />{SITE[p]} post</button>)}
    </Menu>
  );
}

/** The posts of one day and part, with "Now" between them when it is that time today. */
function Items({ list, part, day, tz, now, today, hints }: { list: Post[]; part: DayPart; day: string } & Pick<Shared, "tz" | "now" | "today" | "hints">) {
  const items = list.map((p) => <Card key={p.id} post={p} hints={hints.get(p.id)} />);
  const h = Number(localTime(now, tz).slice(0, 2));
  if (day === today && ((h >= part.from && h < part.to) || h + 24 < part.to)) {
    items.splice(nowIndex(list, now), 0, <li key="now" className="cal-now"><span>Now <time>{localTime(now, tz)}</time></span></li>);
  }
  return items.length ? <ul aria-label={`${part.name}, ${fmtDay(day)}`}>{items}</ul> : null;
}

/** The parts shown: night only when it holds one of these posts, or while something is being dragged. */
function useParts(days: string[], map: Map<string, Post[]>, tz: string) {
  const dragging = !!useContext(Drag).post;
  const used = new Set(days.flatMap((d) => (map.get(d) ?? []).map((p) => partIdOf(p, tz))));
  return { used, parts: PARTS.filter((p) => p.id !== "night" || used.has("night") || dragging) };
}

export function Week({ slug, days, down, sequences, ...s }: Shared & { slug: string; days: string[]; sequences: Sequence[]; /** Days down the side. */ down: boolean }) {
  const map = daysMap(s.posts, s.tz), { used, parts } = useParts(days, map, s.tz);
  const ctx = { projectTz: s.tz, now: s.now };
  const bands = campaignBands(s.posts, sequences, days, s.tz);
  const bandLink = (b: (typeof bands)[number], style?: CSSProperties) => (
    <Link key={b.id} className="cal-band" to={`/${slug}/campaigns/${b.id}`} style={style} aria-label={`Campaign ${b.name}, ${fmtDay(days[b.from]!)} to ${fmtDay(days[b.to]!)}`}>
      <Icon name="campaigns" size={18} /><span>{b.name}{down && `, ${fmtDayMonth(days[b.from]!)} to ${fmtDayMonth(days[b.to]!)}`}</span>
    </Link>
  );
  const dayHead = (d: string) => (
    <h2 key={d} className={`cal-dayhead ${d === s.today ? "cal-today" : ""} ${d < s.today ? "cal-past" : ""}`} data-day={d} aria-current={d === s.today ? "date" : undefined}>
      <span className="cal-dayname"><span>{fmtWeekday(d)}</span> <span>{Number(d.slice(8))}</span></span>
      {d === s.today && <span className="cal-todayword">Today</span>}
    </h2>
  );
  const slot = (d: string, part: DayPart) => {
    const list = (map.get(d) ?? []).filter((p) => partIdOf(p, s.tz) === part.id), over = slotOver(d, part.id, ctx);
    return (
      <DropCell key={`${d}/${part.id}`} target={{ kind: "day", day: d, part: part.id }} className={`cal-slot ${over ? "cal-past" : ""} ${list.length ? "cal-full" : ""}`} style={partColours(part)}>
        <Items list={list} part={part} day={d} {...s} />
        {!over && <Add day={d} part={part} only={s.only} add={s.add} />}
      </DropCell>
    );
  };
  const partName = (part: DayPart) => <h3 className="cal-partname" style={partColours(part)}>{part.name}</h3>;

  if (down) return (
    <div className="cal-flag cal-down bleed">
      {bands.length > 0 && <div className="cal-bands">{bands.map((b) => bandLink(b))}</div>}
      <div className="cal-grid" style={{ gridTemplateColumns: `72px ${parts.map((p) => (used.has(p.id) ? "minmax(0, 2.2fr)" : "minmax(80px, 1fr)")).join(" ")}` }}>
        <span />
        {parts.map((p) => <div key={p.id} className="cal-parthead">{partName(p)}</div>)}
        {days.map((d) => <div className="cal-row" key={d}>{dayHead(d)}{parts.map((p) => slot(d, p))}</div>)}
      </div>
    </div>
  );
  return (
    <div className="cal-flag bleed">
      <div className="cal-grid cal-heads"><span />{days.map(dayHead)}</div>
      {bands.map((b) => <div className="cal-grid cal-bandrow" key={b.id}>{bandLink(b, { gridColumn: `${b.from + 2} / ${b.to + 3}` })}</div>)}
      {parts.map((p) => <div className="cal-grid cal-stripe" key={p.id} style={partColours(p)}>{partName(p)}{days.map((d) => slot(d, p))}</div>)}
    </div>
  );
}

/** A phone: seven days to pick from, then the chosen day's stripes. */
export function Day({ days, day, pick, ...s }: Shared & { days: string[]; day: string; pick: (day: string) => void }) {
  const map = daysMap(s.posts, s.tz), { parts } = useParts([day], map, s.tz);
  return (
    <>
      <div className="cal-strip" role="group" aria-label="Day">
        {days.map((d) => { const n = map.get(d)?.length ?? 0; return (
          <button type="button" key={d} aria-pressed={d === day} className={d === s.today ? "cal-today" : ""} onClick={() => pick(d)} aria-label={`${fmtDayLong(d)}, ${n} ${n === 1 ? "post" : "posts"}`}>
            <span>{fmtWeekday(d)}</span><strong>{Number(d.slice(8))}</strong>
            <span className="cal-dots" aria-hidden="true">{Array.from({ length: Math.min(n, 4) }, (_, i) => <i key={i} />)}</span>
          </button>); })}
      </div>
      <h2 className="cal-dayname-long">{fmtDayLong(day).replace(/,? \d{4}$/, "")}{day === localDate(s.now, s.tz) && ", today"}</h2>
      <div className="cal-flag cal-one bleed">
        {parts.map((part) => {
          const list = (map.get(day) ?? []).filter((p) => partIdOf(p, s.tz) === part.id), over = slotOver(day, part.id, { projectTz: s.tz, now: s.now });
          return (
            <section key={part.id} className={`cal-slot ${over ? "cal-past" : ""}`} style={partColours(part)}>
              <div className="cal-slothead"><h3 className="cal-partname">{part.name}</h3>{!over && <Add day={day} part={part} only={s.only} add={s.add} word />}</div>
              <Items list={list} part={part} day={day} {...s} />
            </section>
          );
        })}
      </div>
    </>
  );
}

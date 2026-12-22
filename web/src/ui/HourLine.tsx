/** Hours painted in their own colours, with posts standing on them. Lies flat where there is room, stands up where there is not. */
import { Fragment, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { hourColour, hourOf, paintHours } from "@/lib/sky";
import { fmtWeekday, localDate, localTime } from "@/lib/time";
import type { Platform } from "@/lib/types";
import "./HourLine.css";

export interface LineStop { key: number | string; ms: number; platform: Platform; card: ReactNode }
const HOUR = 3_600_000, MIN = 176, MAX = 260, GAP = 12;

/** Where each card's left edge goes, so cards in a row never overlap and each still touches its minute; null when they cannot. Exported for its test. */
export function placeCards(xs: number[], width: number, card: number): number[] | null {
  const lefts: number[] = [];
  let limit = width - card;
  for (let i = xs.length - 1; i >= 0; i--) { lefts[i] = Math.min(limit, xs[i]! - 26); limit = lefts[i]! - card - GAP; }
  for (let i = 0, floor = 0; i < xs.length; i++) { lefts[i] = Math.max(floor, lefts[i]!); floor = lefts[i]! + card + GAP; }
  return lefts.every((l, i) => l + card <= width + 0.5 && xs[i]! >= l && xs[i]! <= l + card) ? lefts : null;
}

/** How the line lies flat at this width, or null when it has to stand up. A page can ask, to lay the rest of itself out. */
export function lay<S extends { ms: number; platform: Platform }>(stops: S[], from: number, to: number, width: number, between: boolean) {
  if (width < 760) return null;
  const xs = stops.map((s) => ((s.ms - from) / Math.max(1, to - from)) * width);
  if (between && xs.some((x, i) => i > 0 && x - xs[i - 1]! < 84)) return null;
  const rows = (["linkedin", "x"] as const).map((p) => stops.filter((s) => s.platform === p));
  for (let card = MAX; card >= MIN; card -= 14) {
    const lefts = (["linkedin", "x"] as const).map((p) => placeCards(xs.filter((_, i) => stops[i]!.platform === p), width, card));
    if (lefts[0] && lefts[1]) return { rows, lefts, card };
  }
  return null;
}

/**
 * LinkedIn stands above the line and X below it. `between` puts something on the line between two stops (the days, in a campaign);
 * without it, the names of the days are written there.
 */
export function HourLine({ stops, from, to, tz, between }: { stops: LineStop[]; from: number; to: number; tz: string; between?: (before: LineStop, after: LineStop) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const hourAt = (ms: number) => hourOf(localTime(ms, tz)), x = (ms: number) => ((ms - from) / Math.max(1, to - from)) * width;

  const plan = lay(stops, from, to, width, !!between);

  if (!plan) return (
    <div ref={box} className="line-up">
      {stops.map((s, i) => {
        const before = stops[i - 1], start = before?.ms ?? (between ? s.ms : from), long = s.ms - start;
        return (
          <Fragment key={s.key}>
            {(before || long > 0) && <span className="line-run" aria-hidden="true" style={{ background: paintHours((f) => hourAt(start + f * long), Math.min(7, Math.max(3, long / (3 * HOUR))), "to bottom") }} />}
            {before && between && <div className="line-between">{between(before, s)}</div>}
            <span className="line-stop" aria-hidden="true" style={{ background: hourColour(hourAt(s.ms)) }} />
            <div className="line-card">{s.card}</div>
          </Fragment>
        );
      })}
    </div>
  );

  const { rows, lefts, card } = plan;
  const days: number[] = [];
  if (!between) for (let t = Math.ceil(from / HOUR) * HOUR; t < to; t += HOUR) if (localDate(t, tz) !== localDate(t - HOUR, tz)) days.push(t);
  return (
    <div ref={box} className="line-flat">
      <div className="line-row above">{rows[0]!.map((s, i) => <div key={s.key} className="line-card" style={{ marginLeft: lefts[0]![i]! - (i ? lefts[0]![i - 1]! + card : 0), width: card }}><span className="line-pole" aria-hidden="true" style={{ left: x(s.ms) - lefts[0]![i]! - 2 }} />{s.card}</div>)}</div>
      <div className="line-band bleed" style={{ background: paintHours((f) => hourAt(from + ((f * window.innerWidth - (window.innerWidth - width) / 2) / width) * (to - from)), Math.min(96, Math.max(24, (to - from) / HOUR))) }} />
      <div className="line-marks">
        {days.map((t) => <span key={t} className="line-day" style={{ left: x(t) }}>{fmtWeekday(localDate(t, tz))} {Number(localDate(t, tz).slice(8))}</span>)}
        {stops.map((s, i) => <Fragment key={s.key}>
          {i > 0 && between && <div className="line-between" style={{ left: (x(stops[i - 1]!.ms) + x(s.ms)) / 2 }}>{between(stops[i - 1]!, s)}</div>}
          <span className="line-peg" aria-hidden="true" style={{ left: x(s.ms) }} />
        </Fragment>)}
      </div>
      <div className="line-row below">{rows[1]!.map((s, i) => <div key={s.key} className="line-card" style={{ marginLeft: lefts[1]![i]! - (i ? lefts[1]![i - 1]! + card : 0), width: card }}><span className="line-pole" aria-hidden="true" style={{ left: x(s.ms) - lefts[1]![i]! - 2 }} />{s.card}</div>)}</div>
    </div>
  );
}

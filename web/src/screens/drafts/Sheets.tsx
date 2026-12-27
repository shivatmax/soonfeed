/** The questions the Drafts screen asks. Each says what will happen, and keeps its own error in view. */
import { type ReactNode, useState } from "react";
import { fmtDay, localDate, zoneCity } from "@/lib/time";
import { SITE } from "@/lib/states";
import type { Post } from "@/lib/types";
import { Button, Field, Sheet } from "@/ui";
import { planAt, upcomingTime } from "../calendar/dropRules";
import { clock, type Day, heldWords, isApproved, isHanded, losesYes, movers, nameOf, room, short, type Story, timeWords } from "./logic";

const name = (s: Story) => nameOf(s);

/** Runs a change for a sheet: closes it when done, else says why not. */
function useTry(onClose: () => void) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const run = (job: () => Promise<unknown>) => {
    setBusy(true); setError("");
    void job().then(onClose, (e: unknown) => { setError(e instanceof Error ? e.message : "That didn't work."); setBusy(false); });
  };
  return { busy, run, error: error && <p className="drafts-error" role="alert">{error}</p> };
}

export function Sure({ title, children, yes, run, onClose }: { title: string; children: ReactNode; yes: string; run: () => Promise<unknown>; onClose: () => void }) {
  const go = useTry(onClose);
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="drafts-form"><p>{children}</p>{go.error}<div className="drafts-end"><Button look="quiet" onClick={onClose}>Cancel</Button><Button disabled={go.busy} onClick={() => go.run(run)}>{yes}</Button></div></div>
    </Sheet>
  );
}

/** More than one post is planned that day. */
export function Which({ day, option, from, onPick, onClose }: { day: Day; option: Story; from: Story[]; onPick: (out: Story) => void; onClose: () => void }) {
  return (
    <Sheet title="Which one should it replace?" onClose={onClose}>
      <div className="drafts-form">
        <p>{name(option)} takes its place on {fmtDay(day.date)}.</p>
        <ul className="drafts-choices">{from.map((s) => <li key={s.key}><Button look="quiet" disabled={isHanded(s)} onClick={() => onPick(s)}>{name(s)}</Button>{isHanded(s) && <span className="small muted">Already handed over, so it stays.</span>}</li>)}</ul>
      </div>
    </Sheet>
  );
}

/** Why a day and time can't be used, or nothing. */
const problem = (post: Post, date: string, time: string, tz: string, now: number) => { const plan = planAt({ ...post, tz }, date, time, { projectTz: tz, now }, true); return plan.kind === "no" ? plan.reason : ""; };

export function Move({ story, days, tz, now, run, onClose }: { story: Story; days: Day[]; tz: string; now: number; run: (date: string, times: Record<number, string>) => Promise<unknown>; onClose: () => void }) {
  const today = localDate(now, tz), apart = new Set(story.posts.map((p) => clock(p, tz))).size > 1;
  const [date, setDate] = useState(story.day && story.day >= today ? story.day : ""), [times, setTimes] = useState<Record<number, string>>(() => Object.fromEntries(story.posts.map((p) => [p.id, clock(p, tz) ?? ""])));
  const go = useTry(onClose), first = story.posts[0]!;
  const why = date ? movers(story, date, times, tz).map((p) => problem(p, date, times[p.id]!, tz, now)).find(Boolean) ?? "" : "";
  const same = !movers(story, date, times, tz).length;
  const there = date !== story.day ? days.find((d) => d.date === date)?.planned ?? [] : [];
  return (
    <Sheet title="Move to another day" onClose={onClose}>
      <form className="drafts-form" onSubmit={(e) => { e.preventDefault(); if (date && !why && !same) go.run(() => run(date, times)); }}>
        <p>{name(story)}</p>
        <div className="drafts-fields">
          <Field label="Day"><input className="input" type="date" required min={today} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          {(apart ? story.posts : [first]).map((p) => (
            <Field key={p.id} label={apart ? `Time on ${SITE[p.platform]}` : "Time"}><input className="input" type="time" required value={times[p.id]} onChange={(e) => setTimes(apart ? { ...times, [p.id]: e.target.value } : Object.fromEntries(story.posts.map((x) => [x.id, e.target.value])))} /></Field>
          ))}
        </div>
        <p className="small muted" role="status">{why || (there.length ? `That day already has ${there.map(name).join(" and ")}. You will have both.` : `Times are in ${zoneCity(tz)}.`)}</p>
        {go.error}
        <div className="drafts-end"><Button look="quiet" onClick={onClose}>Cancel</Button><Button type="submit" disabled={go.busy || !date || !!why || same}>Move</Button></div>
      </form>
    </Sheet>
  );
}

/** Where a draft should go: a day that already has something, or any other. A taken day asks what to do with both. */
export function ChooseDay({ story, days, tz, now, start, onPut, onOption, onClose }: {
  story: Story; days: Day[]; tz: string; now: number; /** The day and time the fields begin with. */ start: { date: string; time: string };
  onPut: (date: string, time: string, out?: Story) => Promise<unknown>; onOption: (date: string, time: string) => Promise<unknown>; onClose: () => void;
}) {
  const [date, setDate] = useState(start.date), [time, setTime] = useState(start.time), [taken, setTaken] = useState<Day | null>(null);
  const go = useTry(onClose), today = localDate(now, tz), coming = days.filter((d) => d.date >= today), others = coming.filter((d) => d.date !== story.day && (d.planned.length || d.options.length)), why = date ? problem(story.posts[0]!, date, time, tz, now) : "";
  const pick = (d: string, wanted: string) => {
    const t = upcomingTime(d, wanted, tz, tz, now), no = problem(story.posts[0]!, d, t, tz, now);
    if (no) return go.run(() => Promise.reject(new Error(no)));
    setTime(t);
    const there = coming.find((x) => x.date === d), space = there && room(there, story);
    if (space && (space.out || space.ask.length || space.held)) setTaken(there); else go.run(() => onPut(d, t));
  };
  if (taken) {
    const { out, ask, held } = room(taken, story), had = clock((out ?? ask[0])?.posts[0] ?? story.posts[0]!, tz) ?? time, swaps = held && !ask.length ? [] : out ? [out] : ask;
    return (
      <Sheet title={`${fmtDay(taken.date)} is taken`} onClose={onClose}>
        <div className="drafts-form">
          <p>What should happen with {name(story)}?</p>
          <ul className="drafts-choices">
            {held && <li><span className="small muted">{heldWords(held)}</span></li>}
            {swaps.map((s) => (
              <li key={s.key}>
                <Button look="quiet" disabled={go.busy || isHanded(s)} onClick={() => go.run(() => onPut(taken.date, time, s))}>Put it in place of {name(s)}</Button>
                <span className="small muted">{isHanded(s) ? "That one is already handed over, so it stays." : isApproved(s) ? (s.also?.length ? `${losesYes(s)} They stay as options.` : "That one is approved. Swapping takes its approval away. It stays as an option.") : s.also?.length ? "They stay as options for the day." : "That one stays as an option for the day."}</span>
              </li>
            ))}
            <li><Button look="quiet" disabled={go.busy} onClick={() => go.run(() => onPut(taken.date, time))}>Keep both</Button><span className="small muted">This one is planned for {time}.</span></li>
            {!(story.place === "option" && story.day === taken.date) && <li><Button look="quiet" disabled={go.busy} onClick={() => go.run(() => onOption(taken.date, had))}>Save it as an option for that day</Button><span className="small muted">Nothing changes yet. You can swap it in later.{isApproved(story) ? " It loses its approval." : ""}</span></li>}
          </ul>
          {go.error}
          <div className="drafts-end"><Button look="plain" onClick={() => setTaken(null)}>Choose another day</Button></div>
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet title="Choose a day" onClose={onClose}>
      <form className="drafts-form" onSubmit={(e) => { e.preventDefault(); if (date && !why) pick(date, time); }}>
        <p>For {name(story)}</p>
        <div className="drafts-fields">
          <Field label="Day"><input className="input" type="date" required min={today} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Time"><input className="input" type="time" required value={time} onChange={(e) => setTime(e.target.value)} /></Field>
        </div>
        <p className="small muted" role="status">{why || `Times are in ${zoneCity(tz)}.`}</p>
        {go.error}
        <div className="drafts-end"><Button type="submit" disabled={go.busy || !date || !!why}>Use this day</Button></div>
        {others.length > 0 && <>
          <h3>Or a day that already has something</h3>
          <ul className="drafts-daylist">{others.map((d) => (
            <li key={d.date}><button type="button" disabled={go.busy} onClick={() => pick(d.date, d.planned.length ? time : clock(d.options[0]!.posts[0]!, tz) ?? time)}>
              <strong>{fmtDay(d.date)}<span className="sr">, </span></strong><span>{d.planned.length ? d.planned.map((s) => <i key={s.key}><time>{timeWords(s.posts, tz)}</time>{short(s.title)}</i>) : "Nothing chosen yet, only options"}</span>
            </button></li>
          ))}</ul>
        </>}
      </form>
    </Sheet>
  );
}

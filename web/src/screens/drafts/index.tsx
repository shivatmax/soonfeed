/** Drafts: what goes out on each day, what could go out instead, and every other draft waiting for a day. */
import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { keys, usePosts, useProject, useSlug } from "@/lib/data";
import { useNow } from "@/lib/now";
import { addDays, fmtDay, fmtDayLong, localDate, zoneCity } from "@/lib/time";
import { SITE } from "@/lib/states";
import type { Platform, Post } from "@/lib/types";
import { NewPost } from "@/shell/Shell";
import { PageHead } from "@/shell/PageHead";
import { Button, Empty, Failed, Icon, Leaf, Loading, Menu, Segmented, Sheet, useToast } from "@/ui";
import { upcomingTime, usualTime } from "../calendar/dropRules";
import { clock, type Day, days as daysOf, fits, heldWords, isApproved, type Kind, losesYes, nameOf, room, setAside, shelf, short, type Story, whenWords } from "./logic";
import { ChooseDay, Move, Sure, Which } from "./Sheets";
import { DraftCard, Planned } from "./StoryCard";
import { useDesk } from "./useDesk";
import "./drafts.css";

type Ask =
  | { kind: "day" | "move"; story: Story }
  | { kind: "off"; story: Story; keepDay: boolean }
  | { kind: "all"; day: Day }
  | { kind: "which"; day: Day; option: Story; from: Story[] }
  | { kind: "swap"; day: Day; option: Story; out: Story };

const LEAD = "What goes out on each day, what could go out instead, and every other draft.";
const pick = <T extends string>(value: string | null, all: readonly T[]): T => (all.includes(value as T) ? (value as T) : all[0]!);

export default function Drafts() {
  const posts = usePosts(), project = useProject(), error = posts.error ?? project.error;
  if (posts.data && project.data) return <Desk all={posts.data} tz={project.data.tz} />;
  return <><PageHead title="Drafts" lead={LEAD} />{error ? <Failed what="Drafts" error={error} retry={() => { void posts.refetch(); void project.refetch(); }} /> : <Loading />}</>;
}

function Desk({ all, tz }: { all: Post[]; tz: string }) {
  const slug = useSlug(), now = useNow(), toast = useToast(), [params, setParams] = useSearchParams();
  const today = localDate(now, tz), latest = useRef({ all, tz });
  latest.current = { all, tz };
  const client = useQueryClient(); // an Undo may be pressed after this screen is gone: it looks at the posts as they are then
  const readAll = useRef(() => client.getQueryData<Post[]>(keys.posts(slug)) ?? latest.current.all), readTz = useRef(() => latest.current.tz), desk = useDesk(readAll.current, readTz.current);
  const [ask, setAsk] = useState<Ask | null>(null), [busy, setBusy] = useState(false), close = () => setAsk(null);
  const { days, loose, aside } = useMemo(() => ({ days: daysOf(all, tz, today), loose: shelf(all, tz, today), aside: setAside(all, tz, today) }), [all, tz, today]);
  const kind = pick<Kind | "all">(params.get("kind"), ["all", "video", "picture", "words"]), platform = pick<Platform | "all">(params.get("platform"), ["all", "linkedin", "x"]);
  const filter = (key: string, value: string) => setParams((p) => { const q = new URLSearchParams(p); if (value === "all") q.delete(key); else q.set(key, value); return q; }, { replace: true, preventScrollReset: true });
  const shown = loose.filter((s) => fits(s, kind, platform));

  /** The button that was pressed may be gone afterwards: the keyboard goes on from the day, or from the list. */
  const land = (date?: string | null) => setTimeout(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    (document.querySelector<HTMLElement>(date ? `[data-day="${date}"] h3` : "#drafts-all") ?? document.querySelector<HTMLElement>("#drafts-days"))?.focus({ preventScroll: true });
  }, 60);
  /** For buttons on the page; sheets show their own errors. */
  const run = async <T,>(job: () => Promise<T>, date?: string | null): Promise<T | undefined> => {
    setBusy(true);
    try { return await job(); } catch (e) { toast.fail(e); return undefined; } finally { setBusy(false); land(date); }
  };
  const put = async (story: Story, date: string, time: string, out?: Story, keep = false) => { await desk.put(story, date, upcomingTime(date, time, tz, tz, now), out, keep); land(date); };
  const swap = (day: Day, option: Story, out: Story) => { if (isApproved(out)) setAsk({ kind: "swap", day, option, out }); else { close(); void run(() => put(option, day.date, "09:00", out), day.date); } };
  /** Use this one on that day: at once when it is clear what it replaces. */
  const use = (day: Day, option: Story) => {
    const { out, ask: from } = room(day, option);
    if (from.length) setAsk({ kind: "which", day, option, from });
    else if (out) swap(day, option, out);
    else { close(); void run(() => put(option, day.date, clock((option.day === day.date ? option : day.options[0] ?? option).posts[0]!, tz) ?? "09:00", undefined, option.day === day.date), day.date); }
  };
  const usual = (story: Story, date: string) => upcomingTime(date, usualTime(all, story.posts[0]!.platform, now), tz, tz, now);
  const free = () => { let d = addDays(today, 1); while (days.some((x) => x.date === d && (x.planned.length || x.out.length))) d = addDays(d, 1); return d; };

  // the first thing on the page that waits for a yes or a new time has the filled button
  const next = days.flatMap((d) => d.planned).find((s) => s.posts.some((p) => p.status === "draft" || p.state === "missed"));

  if (!days.length && !loose.length && !aside.length) return (
    <><PageHead title="Drafts" lead={LEAD} /><Empty title="No drafts yet" action={<NewPost label="Start a draft" look="main" />}>Write one yourself, or ask for a few options in Ideas. Then choose a day for each one here.</Empty></>
  );

  const useButton = (day: Day, option: Story) => {
    const { out, ask: from, held } = room(day, option), words = out || from.length ? "Use this instead" : "Use this";
    if (held) return <p className="small muted">{heldWords(held)}</p>;
    return <Button look="soft" disabled={busy} aria-label={`${words}: ${option.title}`} onClick={() => use(day, option)}>{words}</Button>;
  };

  return (
    <div className="drafts">
      <PageHead title="Drafts" lead={LEAD}>
        {days.length > 0 && loose.length > 0 && <Button look="quiet" onClick={() => { const h = document.querySelector<HTMLElement>("#drafts-all"); h?.scrollIntoView?.(); h?.focus({ preventScroll: true }); }}>See all drafts ({loose.length})</Button>}
      </PageHead>

      <section aria-labelledby="drafts-days">
        <div className="drafts-title"><h2 id="drafts-days" tabIndex={-1}>Your days</h2>{days.length > 0 && <p className="small muted">Times are in {zoneCity(tz)}. Nothing posts by itself.</p>}</div>
        {!days.length && <p className="drafts-none">No day has a post yet. Choose a day for one of the drafts below.</p>}
        {days.map((day) => (
          <section key={day.date} className="drafts-day" data-day={day.date} aria-labelledby={`drafts-${day.date}`}>
            <Leaf date={day.date} time={clock((day.planned[0] ?? day.options[0] ?? day.out[0]!).posts[0]!, tz)} />
            <div className="drafts-day-in">
              <h3 id={`drafts-${day.date}`} tabIndex={-1}>{whenWords(day.date, today)}<span className="sr">, {fmtDayLong(day.date)}</span></h3>
              {day.planned.map((s) => (
                <Planned key={s.key} story={s} tz={tz} main={s === next} busy={busy}
                  onApprove={async () => (await run(() => desk.approve(s), day.date)) ?? []}
                  onTakeBack={() => void run(() => desk.takeBack(s), day.date)}
                  onMove={() => setAsk({ kind: "move", story: s })}
                  onOff={(keepDay) => { if (isApproved(s)) setAsk({ kind: "off", story: s, keepDay }); else void run(() => desk.off(s, keepDay), day.date); }} />
              ))}
              {day.out.map((s) => <p key={s.key} className="small muted">Posted on {s.posts.map((p) => SITE[p.platform]).join(" and ")}: “{short(s.title)}”</p>)}
              {day.date >= today && (day.options.length > 0 || loose.length > 0) && (
                <div className="drafts-options">
                  <div className="drafts-title">
                    {day.options.length > 0 && <h4>{day.planned.length || day.out.length ? `Other options for this day (${day.options.length})` : "Choose one for this day"}</h4>}
                    {loose.length > 0 && <Button look="plain" disabled={busy} aria-label={`Pick from all drafts for ${fmtDay(day.date)}`} onClick={() => setAsk({ kind: "all", day })}>Pick from all drafts</Button>}
                  </div>
                  {day.options.length > 0 && <ul className="drafts-row">{day.options.map((o) => (
                    <li key={o.key}><DraftCard story={o} lines={2}>
                      {useButton(day, o)}
                      <Menu label={`More for ${o.title}`} trigger={<Icon name="more" />}>
                        <Link role="menuitem" to={`/${slug}/write/${o.posts[0]!.id}`}><Icon name="edit" size={18} />Edit</Link>
                        <button type="button" role="menuitem" onClick={() => setAsk({ kind: "day", story: o })}><Icon name="calendar" size={18} />Choose another day</button>
                        <button type="button" role="menuitem" disabled={busy} onClick={() => void run(() => desk.off(o, false), day.date)}>Back to drafts</button>
                        <button type="button" role="menuitem" disabled={busy} onClick={() => void run(() => desk.aside(o), day.date)}>Set aside</button>
                      </Menu>
                    </DraftCard></li>
                  ))}</ul>}
                </div>
              )}
            </div>
          </section>
        ))}
      </section>

      <section aria-labelledby="drafts-all">
        <h2 id="drafts-all" tabIndex={-1}>More drafts ({loose.length})</h2>
        {loose.length === 0 ? <p className="drafts-none">Every draft has a day. New ones wait here until you choose one.</p> : <>
          <div className="drafts-filters">
            <Segmented<Kind | "all"> label="What is in it" value={kind} onChange={(v) => filter("kind", v)} options={[{ value: "all", label: "All" }, { value: "video", label: "Video" }, { value: "picture", label: "Picture" }, { value: "words", label: "Words only" }]} />
            <Segmented<Platform | "all"> label="Platform" value={platform} onChange={(v) => filter("platform", v)} options={[{ value: "all", label: "All" }, { value: "linkedin", label: "LinkedIn" }, { value: "x", label: "X" }]} />
          </div>
          {shown.length === 0 && <p className="drafts-none" role="status">No draft is like that. <button type="button" className="drafts-more" onClick={() => setParams({}, { replace: true, preventScrollReset: true })}>Show all of them</button></p>}
          <ul className="drafts-grid">{shown.map((s) => (
            <li key={s.key}><DraftCard story={s} prefer={platform} level="h3">
              <Button look="soft" disabled={busy} aria-label={`Choose a day: ${s.title}`} onClick={() => setAsk({ kind: "day", story: s })}>Choose a day</Button>
              <Link className="btn quiet" to={`/${slug}/write/${(s.posts.find((p) => p.platform === platform) ?? s.posts[0]!).id}`} aria-label={`Edit: ${s.title}`}>Edit</Link>
              <Menu label={`More for ${s.title}`} trigger={<Icon name="more" />}><button type="button" role="menuitem" disabled={busy} onClick={() => void run(() => desk.aside(s))}>Set aside</button></Menu>
            </DraftCard></li>
          ))}</ul>
        </>}
      </section>

      {aside.length > 0 && (
        <details className="drafts-aside">
          <summary>Set aside ({aside.length})</summary>
          <ul className="drafts-grid">{aside.map((s) => <li key={s.key}><DraftCard story={s} lines={2} level="h3"><Button look="quiet" disabled={busy} aria-label={`Bring back: ${s.title}`} onClick={() => void run(() => desk.bringBack(s))}>Bring back</Button></DraftCard></li>)}</ul>
        </details>
      )}

      {ask?.kind === "all" && (
        <Sheet title={`Pick one for ${fmtDay(ask.day.date)}`} onClose={close} wide>
          <ul className="drafts-row">{loose.map((s) => <li key={s.key}><DraftCard story={s} lines={2} level="h3">{useButton(ask.day, s)}</DraftCard></li>)}</ul>
        </Sheet>
      )}
      {ask?.kind === "which" && <Which day={ask.day} option={ask.option} from={ask.from} onPick={(out) => swap(ask.day, ask.option, out)} onClose={close} />}
      {ask?.kind === "swap" && (
        <Sure title="Swap the approved post?" yes="Swap them" run={() => put(ask.option, ask.day.date, "09:00", ask.out)} onClose={close}>
          {`${losesYes(ask.out)} ${nameOf(ask.out)} ${ask.out.also?.length ? "stay as options" : "stays as an option"} for the day.`}
        </Sure>
      )}
      {ask?.kind === "off" && (
        <Sure title={ask.keepDay ? "Take it off this day?" : "Back to drafts?"} yes={ask.keepDay ? "Take it off" : "Move it back"} run={async () => { await desk.off(ask.story, ask.keepDay); land(ask.story.day); }} onClose={close}>
          This post is approved. {ask.keepDay ? "Taking it off the day" : "Moving it back"} takes its approval away.
        </Sure>
      )}
      {ask?.kind === "move" && <Move story={ask.story} days={days} tz={tz} now={now} run={async (date, times) => { await desk.move(ask.story, date, times); land(date); }} onClose={close} />}
      {ask?.kind === "day" && (() => {
        const story = ask.story, date = free();
        return <ChooseDay story={story} days={days} tz={tz} now={now} start={{ date, time: usual(story, date) }} onClose={close}
          onPut={(d, t, out) => put(story, d, t, out)} onOption={async (d, t) => { await desk.option(story, d, upcomingTime(d, t, tz, tz, now)); land(d); }} />;
      })()}
    </div>
  );
}

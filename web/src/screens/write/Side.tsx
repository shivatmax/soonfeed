/** The narrow side of Write: when the post goes out, and what to look at before approving it. */
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { type PostActions, useSlug } from "@/lib/data";
import { fmtDay, localDate, localTime, zoneCity } from "@/lib/time";
import type { Finding, Post } from "@/lib/types";
import { Button, Icon, Leaf, Sheet } from "@/ui";
import { PasteLink } from "../today/PasteLink";
import type { Tick } from "./checks";
import { Findings } from "./PartCard";

/** The day and clock time to show: the planned one, or when it really went out. */
export function moment(post: Post, ms: number | null): { day: string; clock: string | null } {
  if (post.status === "published") return ms === null ? { day: post.published_at_raw, clock: null } : { day: fmtDay(localDate(ms, post.tz)), clock: localTime(ms, post.tz) };
  return { day: post.local_date ? fmtDay(post.local_date) : "", clock: post.local_time };
}

export function GoesOut({ post, ms, readOnly, actions, dayInput, children }: { post: Post; ms: number | null; readOnly: boolean; actions: PostActions; dayInput: RefObject<HTMLInputElement | null>; children?: ReactNode }) {
  const [date, setDate] = useState(post.local_date ?? ""), [time, setTime] = useState(post.local_time ?? ""), [error, setError] = useState(""), [fixing, setFixing] = useState(false);
  useEffect(() => { setDate(post.local_date ?? ""); setTime(post.local_time ?? ""); }, [post.local_date, post.local_time]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const later = (d: string, t: string) => {
    setDate(d); setTime(t); setError("");
    clearTimeout(timer.current);
    // A date field reports half-typed years, so wait for typing to stop.
    if (!!d === !!t && (d !== (post.local_date ?? "") || t !== (post.local_time ?? ""))) timer.current = setTimeout(() => { actions.update(post.id, { local_date: d || null, local_time: t || null }).catch((e: Error) => { setDate(d); setTime(t); setError(e.message); }); }, 700);
  };
  const { clock, day } = moment(post, ms);
  return (
    <section className="write-card write-when" aria-label={readOnly ? "Went out" : "Goes out"}>
      <div className="write-card-in">
        <Leaf date={ms === null ? post.local_date : localDate(ms, post.tz)} time={clock} />
        <div className="write-moment"><h2>{readOnly ? "Went out" : "Goes out"}</h2><p>{clock ? <><time>{clock}</time><span>{day}, {zoneCity(post.tz)} time</span></> : <span>{readOnly ? day || "Date unknown" : "No time yet"}</span>}</p></div>
        {readOnly && <Button look="quiet" onClick={() => setFixing(true)}>Correct the time or link</Button>}
        {fixing && <Sheet title="Correct the time or link" onClose={() => setFixing(false)}><PasteLink post={post} done={() => setFixing(false)} /></Sheet>}
        {!readOnly && (
          <>
            <div className="write-fields">
              <label className="field"><span>Day</span><input ref={dayInput} className="input" type="date" value={date} aria-invalid={!!error} onChange={(e) => later(e.target.value, time)} /></label>
              <label className="field"><span>Time</span><input className="input" type="time" value={time} aria-invalid={!!error} onChange={(e) => later(date, e.target.value)} /></label>
            </div>
            {!!date !== !!time && <p className="small write-warn">Give both a day and a time.</p>}
            {error && <p className="small write-warn" role="alert">{error}</p>}
          </>
        )}
        <div className="write-row">{children}{!readOnly && (date || time) && <Button look="plain" onClick={() => later("", "")}>Clear time</Button>}</div>
        {!readOnly && <p className="small muted">Planned only: nothing posts by itself.</p>}
      </div>
    </section>
  );
}

/** Notes that lead somewhere else: the post that already said it, or the Make screen. */
const leads = (f: Finding, slug: string) => (f.rule === "said-before" && f.post ? { to: `/${slug}/write/${f.post}`, label: "Open that post" }
  : f.rule === "nothing-to-show" ? { to: `/${slug}/library/make`, label: "Make something" } : null);

const MARK = { yes: "check", no: "bang", warn: "bang" } as const;
export function Checklist({ title, list, whole, onFinding, marked, onMarked }: { title: string; list: Tick[]; whole: Finding[]; onFinding: (f: Finding) => void; marked: number; onMarked: () => void }) {
  const slug = useSlug(), linked = whole.flatMap((f) => { const go = leads(f, slug); return go ? [{ f, ...go }] : []; });
  return (
    <section className="write-card write-card-in" aria-label={title}>
      <h2>{title}</h2>
      <ul className="write-ticks">
        {list.map((t) => <li key={t.text} className={t.mark}><i><Icon name={MARK[t.mark]} size={16} /></i><span>{t.mark !== "yes" && <span className="sr">Not ready: </span>}{t.text}</span></li>)}
        {!whole.length && !marked && !list.some((t) => t.mark === "no") && <li className="yes"><i><Icon name="check" size={16} /></i><span>Nothing flagged by the checks</span></li>}
      </ul>
      {marked > 0 && <Button look="quiet" onClick={onMarked}>{marked === 1 ? "Show 1 note in your words" : `Show ${marked} notes in your words`}</Button>}
      {linked.length > 0 && (
        <ul className="write-checks" aria-label="Worth a look">
          {linked.map(({ f, to, label }) => <li key={f.rule} className="soft"><Link to={to}><b>Check</b> <span>{f.message}. <u>{label}</u></span></Link></li>)}
        </ul>
      )}
      <Findings label="Checks for the whole post" list={whole.filter((f) => !leads(f, slug))} onPick={onFinding} />
    </section>
  );
}

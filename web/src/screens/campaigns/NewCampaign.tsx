import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router";
import { ApiError } from "@/lib/api";
import { useSlug } from "@/lib/data";
import { hourColour, hourOf } from "@/lib/sky";
import { SITE } from "@/lib/states";
import { fmtDay, localDate, zoneCity } from "@/lib/time";
import type { Platform, Post } from "@/lib/types";
import { Button, Field, Loading, PlatformMark, Sheet, useToast } from "@/ui";
import { type Template, useCampaignActions, useTemplates } from "./api";
import { days, defaultAnchor, posts as postsWord, previewDays } from "./logic";
import { Strip } from "./Strip";

export default function NewCampaign({ posts, tz, now, onClose }: { posts: Post[]; tz: string; now: number; onClose: () => void }) {
  const templates = useTemplates(), actions = useCampaignActions(), toast = useToast(), go = useNavigate(), slug = useSlug();
  const today = localDate(now, tz);
  const [name, setName] = useState("");
  const [from, setFrom] = useState("");
  const [anchor, setAnchor] = useState("");
  const [times, setTimes] = useState<Partial<Record<Platform, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const t = templates.data?.templates.find((x) => x.id === from);
  const day = t ? anchor || defaultAnchor(t, today) : "";
  const rows = t && day ? previewDays(t, day, times, posts, tz, now) : [];
  const past = rows.filter((r) => r.past).length;
  const platforms = t ? (["linkedin", "x"] as const).filter((p) => t.steps.some((s) => s.platform === p)) : [];
  const missing = templates.error instanceof ApiError && templates.error.status === 404;

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const called = name.trim() || t?.name;
    if (!called) return setError("Give the campaign a name.");
    setBusy(true); setError("");
    try {
      const chosen = Object.fromEntries(Object.entries(times).filter(([, v]) => v));
      const made = t ? await actions.fromTemplate({ template: t.id, name: called, anchor_date: day, times: chosen }) : await actions.create(called);
      if (t) toast.say(`Made ${postsWord(t.steps.length)} as drafts.`);
      void go(`/${slug}/campaigns/${made.id}`);
    } catch (err) { setError(err instanceof Error ? err.message : "That didn't work."); setBusy(false); }
  };

  const shape = (x: Template) => {
    const start = Math.min(...x.steps.map((st) => st.day)), long = Math.max(...x.steps.map((st) => st.day)) - start + 1;
    return <Strip label={`${postsWord(x.steps.length)} over ${days(long)}`} blocks={x.steps.map((st) => ({ day: st.day - start, hour: hourOf(st.time), platform: st.platform }))} />;
  };

  return (
    <Sheet title="New campaign" onClose={onClose} wide>
      <form className={`camp-new ${t ? "with" : ""}`} onSubmit={create}>
        <div className="camp-form">
          <fieldset className="camp-from">
            <legend><span className="camp-step" aria-hidden="true">1</span>Start from</legend>
            <label><input type="radio" name="from" checked={!from} onChange={() => setFrom("")} /><span><b>Blank</b><span className="small muted">Add posts yourself</span></span></label>
            {templates.data?.templates.map((x) => (
              <label key={x.id}><input type="radio" name="from" checked={from === x.id} onChange={() => { setFrom(x.id); setAnchor(""); setTimes({}); }} />
                <span><b>{x.name}</b><span className="small muted">{x.about} {postsWord(x.steps.length)}.{x.source === "project" ? " Yours." : ""}</span>{x.steps.length > 0 && shape(x)}</span></label>
            ))}
          </fieldset>
          {templates.isPending && <Loading rows={2} />}
          {templates.error && <p className="camp-note" role="status">{missing ? "Templates aren't available yet. Restart Soonfeed to load them. A blank campaign works now." : `Templates didn't load. ${templates.error.message}`}
            {!missing && <Button look="plain" onClick={() => void templates.refetch()}>Try again</Button>}</p>}
          {templates.data?.broken.map((b) => <p key={b.id} className="camp-note">Template file {b.id} couldn't be read: {b.error}</p>)}
        </div>
        <div className="camp-form">
          <h3 className="camp-title"><span className="camp-step" aria-hidden="true">2</span>Name it</h3>
          <Field label="Name"><input className="input" value={name} maxLength={120} placeholder={t?.name ?? "Spring launch"} onChange={(e) => setName(e.target.value)} /></Field>
          {t && (
            <>
              <h3 className="camp-title"><span className="camp-step" aria-hidden="true">3</span>Pick the days</h3>
              <Field label={t.anchor}><input className="input" type="date" required value={day} min={today} onChange={(e) => setAnchor(e.target.value)} /></Field>
              <div className="camp-times">
                {platforms.map((p) => <Field key={p} label={`${SITE[p]} time`}><input className="input" type="time" value={times[p] ?? ""} onChange={(e) => setTimes({ ...times, [p]: e.target.value })} /></Field>)}
              </div>
              <p className="small muted">Leave a time empty to keep the template's. Times are {zoneCity(tz)} time.</p>
              <ol className="camp-days" aria-label="Resulting days">
                {rows.map((r, i) => (
                  <li key={i} className={r.past ? "past" : ""}>
                    <i aria-hidden="true" style={{ background: hourColour(hourOf(r.time)) }} /><time>{fmtDay(r.date)} {r.time}</time><PlatformMark platform={r.platform} size={18} /><span>{r.role}</span>
                    {(r.past || r.warnings.length > 0) && <span className="camp-warn">{[...(r.past ? ["In the past"] : []), ...r.warnings].join(". ")}</span>}
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
        <div className="camp-acts">
          {(error || past > 0) && <p className="camp-error" role="alert">{error || `${postsWord(past)} would be in the past. Pick a later day.`}</p>}
          <Button look="quiet" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy || past > 0}>{busy ? "Creating…" : "Create campaign"}</Button>
        </div>
      </form>
    </Sheet>
  );
}

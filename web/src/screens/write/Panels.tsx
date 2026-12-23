/** Openings, versions, options and the reasons behind a post. */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { keys, useRevisions, useSlug } from "@/lib/data";
import { isBusy, type Job, useCancelJob, useJobDone, useJobs, useStartJob } from "@/lib/jobs";
import { useNow } from "@/lib/now";
import type { Part, Platform, Post, Project } from "@/lib/types";
import { fmtMoment } from "@/lib/time";
import { FeedPost } from "@/previews";
import { Button, Failed, Field, Icon, IconButton, Loading, Sheet, useToast } from "@/ui";
import { useEngine } from "../ideas/api";
import { wordDiff } from "./diff";
import { type Draft, draftOf, firstLine, replaceFirstLine } from "./ops";
import { fields } from "./store";

export interface Look { profiles: Project["profiles"]; theme: "light" | "dark"; device: "desktop" | "phone" }
function Preview({ platform, parts, look, foldOnly }: { platform: Platform; parts: Part[]; look: Look; foldOnly?: boolean }) {
  const slug = useSlug(), now = useNow();
  return <div className="write-stage"><FeedPost platform={platform} parts={parts} profiles={look.profiles} slug={slug} postedMs={null} atMs={now} theme={look.theme} device={look.device} foldOnly={foldOnly} hideReplies={foldOnly} /></div>;
}

/** Ask the writing engine to rework this post. The words on screen are saved first and stay in Versions. */
export function Improve({ postId, disabled, run }: { postId: number; disabled: boolean; run: (fn: () => Promise<unknown>) => Promise<void> }) {
  const slug = useSlug(), qc = useQueryClient(), toast = useToast(), engine = useEngine(), start = useStartJob(), cancel = useCancelJob();
  const [wish, setWish] = useState("");
  const jobs = useJobs("improve"), mine = jobs.data?.filter((j) => j.input.post_id === postId), last = mine?.reduce<Job | undefined>((a, j) => (!a || j.id > a.id ? j : a), undefined);
  const busy = !!last && isBusy(last), notes = last?.status === "done" && Array.isArray(last.result.notes) ? (last.result.notes as string[]) : [];
  useJobDone(mine, (j) => {
    if (j.status !== "done") return;
    setWish("");
    toast.say("New version ready. The old one is in Versions.");
    void qc.invalidateQueries({ queryKey: keys.posts(slug) });
    void qc.invalidateQueries({ queryKey: keys.revisions(slug, postId) });
  });
  return (
    <details className="write-panel">
      <summary>Improve with your writing engine {busy && <span className="muted small" role="status">{last.progress || "Waiting to start"}</span>}</summary>
      {engine.data && !engine.data.ready
        ? <p className="small">{engine.data.reason || "No writing engine is set up yet."} <Link to={`/${slug}/settings`}>Choose one in Settings</Link></p>
        : (
          <form className="write-improve" onSubmit={(e) => { e.preventDefault(); if (wish.trim() && !busy && !disabled) void run(() => start.mutateAsync({ kind: "improve", input: { post_id: postId, wish: wish.trim() } })); }}>
            <Field label="What should be better?"><textarea className="input" rows={2} maxLength={1000} value={wish} onChange={(e) => setWish(e.target.value)} placeholder="Shorter, and start with the result" /></Field>
            <div className="write-row">
              <Button type="submit" look="soft" disabled={!wish.trim() || busy || disabled || start.isPending}>Improve</Button>
              {busy && <Button look="plain" onClick={() => cancel.mutate(last.id, { onError: toast.fail })}>Cancel</Button>}
            </div>
          </form>
        )}
      {last?.status === "error" && <p className="small" role="alert">{last.error}</p>}
      {notes.length > 0 && <><p className="small">Still worth a look in the last version:</p><ul className="small">{notes.map((n) => <li key={n}>{n}</li>)}</ul></>}
    </details>
  );
}

export function Openings({ hooks, parts, platform, look, readOnly, onHooks, onUse }: {
  hooks: string[]; parts: Part[]; platform: Platform; look: Look; readOnly: boolean; onHooks: (h: string[]) => void; onUse: (text: string, hooks: string[]) => void;
}) {
  const [at, setAt] = useState(0), i = Math.min(at, hooks.length - 1);
  const now = firstLine(parts[0]?.text ?? ""), shown = hooks[i];
  const step = (d: number) => setAt((i + d + hooks.length) % hooks.length);
  if (readOnly && !hooks.length) return null;
  return (
    <details className="write-panel" data-draft>
      <summary>Openings <span className="muted small">{hooks.length || "none yet"}</span></summary>
      <p className="small muted">Keep several first lines and see each above the fold before you pick one.</p>
      {!readOnly && <Button look="quiet" disabled={!now || hooks.includes(now) || hooks.length >= 12} onClick={() => { onHooks([...hooks, now]); setAt(hooks.length); }}>Keep the current first line</Button>}
      {shown !== undefined && (
        <div className="write-shelf" role="group" aria-label="Kept openings" tabIndex={0} onKeyDown={(e) => {
          if ((e.target as HTMLElement).tagName === "TEXTAREA") return;
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); step(e.key === "ArrowLeft" ? -1 : 1); }
        }}>
          <div className="write-row">
            <IconButton label="Previous opening" onClick={() => step(-1)}><Icon name="back" /></IconButton>
            <span className="small" aria-live="polite">Opening {i + 1} of {hooks.length}</span>
            <IconButton label="Next opening" onClick={() => step(1)}><Icon name="next" /></IconButton>
          </div>
          <textarea className="input" aria-label={`Opening ${i + 1}`} rows={2} maxLength={600} value={shown} readOnly={readOnly} onChange={(e) => onHooks(hooks.map((h, j) => (j === i ? e.target.value : h)))} />
          <Preview platform={platform} look={look} foldOnly parts={parts.map((p, j) => (j === 0 ? { ...p, text: replaceFirstLine(p.text, shown) } : p))} />
          {!readOnly && (
            <div className="write-row">
              <Button look="soft" disabled={shown === now} onClick={() => onUse(shown, now && !hooks.includes(now) ? [...hooks, now].slice(-12) : hooks)}>Use this opening</Button>
              <Button look="plain" onClick={() => onHooks(hooks.filter((_, j) => j !== i))}>Remove from list</Button>
            </div>
          )}
        </div>
      )}
    </details>
  );
}

const joined = (parts: { text: string }[]) => parts.map((p) => p.text).join("\n\n");
const filesOf = (parts: { media: { asset_id: number; alt_text: string }[] }[]) => JSON.stringify(parts.map((p) => p.media.map((m) => [m.asset_id, m.alt_text])));

export function Diff({ from, to, label }: { from: { text: string; media: { asset_id: number; alt_text: string }[] }[]; to: typeof from; label: string }) {
  const bits = wordDiff(joined(from), joined(to));
  const same = bits.every((b) => b.op === "same");
  return (
    <section className="write-diff" aria-label={label}>
      <h3>{label}</h3>
      {same ? <p className="muted">The words are the same.</p> : (
        <p className="write-difftext">{bits.map((b, i) => (b.op === "same" ? <span key={i}>{b.text}</span> : b.op === "in" ? <ins key={i}>{b.text}</ins> : <del key={i}>{b.text}</del>))}</p>
      )}
      {filesOf(from) !== filesOf(to) && <p className="small">The files or their alt text differ too.</p>}
    </section>
  );
}

/** What the other version has outside the words of the post, where it differs from the screen. */
export function OtherDetails({ other, mine }: { other: Post; mine: Draft }) {
  const a = fields(draftOf(other)), b = fields(mine);
  return (
    <>
      {a.title !== b.title && <section><h3>Title</h3><p className="write-difftext">{a.title || "Taken from the first line"}</p></section>}
      {a.note !== b.note && <section><h3>{other.status === "published" ? "Note on how it did" : "Private note"}</h3><p className="write-difftext">{a.note || "Empty"}</p></section>}
      {a.hooks.join("\n") !== b.hooks.join("\n") && <section><h3>Openings</h3>{a.hooks.length ? <ul className="write-notes">{a.hooks.map((h, i) => <li key={i}>{h}</li>)}</ul> : <p>None kept</p>}</section>}
    </>
  );
}

export function Versions({ post, parts, look, readOnly, onRestore }: { post: Post; parts: Part[]; look: Look; readOnly: boolean; onRestore: (id: number) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="write-panel" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>Versions</summary>
      {open && <VersionList post={post} parts={parts} look={look} readOnly={readOnly} onRestore={onRestore} />}
    </details>
  );
}
function VersionList({ post, parts, look, readOnly, onRestore }: Parameters<typeof Versions>[0]) {
  const revisions = useRevisions(post.id);
  const [at, setAt] = useState<number | null>(null);
  if (revisions.isPending) return <Loading rows={1} />;
  if (revisions.error) return <Failed what="Versions" error={revisions.error} retry={() => revisions.refetch()} />;
  const list = revisions.data;
  if (!list.length) return <p className="small muted">No earlier versions yet. One is kept when you change the post.</p>;
  const i = Math.max(0, Math.min(at ?? list.length - 1, list.length - 1)), r = list[i]!;
  return (
    <div className="write-versions">
      <div className="write-row">
        <IconButton label="Older version" disabled={i === 0} onClick={() => setAt(i - 1)}><Icon name="back" /></IconButton>
        <span aria-live="polite">{i + 1} of {list.length}: {r.label} <time className="muted">{fmtMoment(Date.parse(r.at), post.tz)}</time></span>
        <IconButton label="Newer version" disabled={i === list.length - 1} onClick={() => setAt(i + 1)}><Icon name="next" /></IconButton>
      </div>
      {r.verdict && <p><b>Verdict:</b> {r.verdict}</p>}
      {r.notes.length > 0 && <ul className="write-notes">{r.notes.map((n, j) => <li key={j}>{n}</li>)}</ul>}
      <Preview platform={post.platform} parts={r.content.parts} look={look} />
      <Diff label="Changes from this version to now" from={r.content.parts} to={parts} />
      {post.approved_content && <Diff label="Changes from the approved version to this one" from={post.approved_content.parts} to={r.content.parts} />}
      {!readOnly && <Button look="quiet" onClick={() => onRestore(r.id)}>Restore this version</Button>}
    </div>
  );
}

export const LETTERS = "ABCDEFGHIJ";

export function Compare({ options, current, look, onUse, onClose }: { options: Post[]; current: number; look: Look; onUse: (id: number) => void; onClose: () => void }) {
  const [a, setA] = useState(current), [b, setB] = useState(() => options.find((o) => o.id !== current)!.id);
  return (
    <Sheet title="Compare options" onClose={onClose} wide>
      <div className="write-compare">{([[a, setA, "Left"], [b, setB, "Right"]] as const).map(([id, set, side]) => {
        const o = options.find((x) => x.id === id) ?? options[0]!;
        return (
          <section key={side}>
            <select className="input" aria-label={`${side} option`} value={id} onChange={(e) => set(Number(e.target.value))}>
              {options.map((x, i) => <option key={x.id} value={x.id}>Option {LETTERS[i]}{x.why.recommended ? " (Recommended)" : ""}</option>)}
            </select>
            <Preview platform={o.platform} parts={o.parts} look={look} />
            {(o.status === "idea" || o.status === "skipped") && <Button look="soft" onClick={() => onUse(o.id)}>Use this one</Button>}
          </section>
        );
      })}</div>
    </Sheet>
  );
}

const webLink = (url?: string) => (url && /^https?:\/\//i.test(url.trim()) ? url.trim() : null);
export function WhySheet({ post, onClose }: { post: Post; onClose: () => void }) {
  const w = post.why;
  return (
    <Sheet title="Why this post" onClose={onClose}>
      <div className="write-why">
        {!w.angle && !w.reasons?.length && !w.tests && !w.refs?.length && <p className="muted">No reasons were kept with this post. Posts written from research carry them.</p>}
        {w.angle && <section><h3>Angle</h3><p>{w.angle}</p></section>}
        {!!w.reasons?.length && <section><h3>Reasons</h3><ul className="write-notes">{w.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul></section>}
        {w.tests && <section><h3>What it tests</h3><p>{w.tests}</p></section>}
        {!!w.refs?.length && <section><h3>Looked at</h3><ul className="write-refs">{w.refs.map((r, i) => (
          <li key={i}><b>{webLink(r.url) ? <a href={webLink(r.url)!} target="_blank" rel="noopener noreferrer">{r.who || r.url}</a> : r.who}</b>
            {r.hook && <span><q>{r.hook}</q></span>}{r.numbers && <span className="small muted">{r.numbers}</span>}{r.why && <span className="small">{r.why}</span>}</li>
        ))}</ul></section>}
      </div>
    </Sheet>
  );
}

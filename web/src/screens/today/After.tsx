/** What comes after posting: answering comments, what a post tried, and a new time for one that was missed. */
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api, projectPath } from "@/lib/api";
import { usePostActions, useSlug } from "@/lib/data";
import { isBusy, useCancelJob, useJob, useStartJob } from "@/lib/jobs";
import { useKept } from "@/lib/kept";
import { SITE } from "@/lib/states";
import { fmtDay } from "@/lib/time";
import type { Post } from "@/lib/types";
import { Button, copyText, Field, PlatformMark, Sheet, useToast } from "@/ui";
import { useEngine } from "../ideas/api";

export interface CommentRow { post_id: number; url: string; done: boolean }
export interface Result { tests: string; age: string; numbers: Record<string, number>; others: number; usual: number | null }
export type TestedRow = Result & { post_id: number };

const count = (n: number) => n.toLocaleString("en-GB");
const posts = (n: number) => `${n} ${n === 1 ? "post" : "posts"}`;
const WORDS: Record<string, string> = { impressions: "views", followers_gained: "new followers" };

export function happened({ age, numbers, others, usual }: Result): string[] {
  const got = Object.entries(numbers).map(([k, v]) => `${count(v)} ${WORDS[k] ?? k}`).join(", ");
  return [`${age[0]!.toUpperCase()}${age.slice(1)}: ${got}.`,
    usual === null ? `Can't tell yet how that compares: ${others} other ${others === 1 ? "post" : "posts"}.` : `Your other posts are usually ${count(usual)} views at ${age} (${posts(others)}).`];
}

export function Comments({ rows }: { rows: { post: Post; row: CommentRow }[] }) {
  const slug = useSlug(), qc = useQueryClient(), toast = useToast();
  const [reply, setReply] = useState<Post | null>(null), [ticked, setTicked] = useState<Record<number, boolean>>({});
  if (!rows.length) return null;
  const tick = async (id: number, done: boolean) => {
    setTicked((t) => ({ ...t, [id]: done }));
    try {
      await api(projectPath(slug, `/posts/${id}/comments`), { json: { done } });
      await qc.invalidateQueries({ queryKey: ["p", slug, "today"] });
    } catch (e) { setTicked((t) => ({ ...t, [id]: !done })); toast.fail(e); }
  };
  return (
    <section className="today-comments" aria-labelledby="today-comments">
      <h2 id="today-comments">After posting</h2>
      <ul className="today-list">{rows.map(({ post, row }) => {
        const done = ticked[post.id] ?? row.done;
        return (
          <li key={post.id} className={`today-answer ${done ? "done" : ""}`}>
            <p><PlatformMark platform={post.platform} size={18} /><span>Answer the comments on “{post.title}”</span></p>
            <span className="today-acts">
              {/^https:\/\//i.test(row.url) && <a className="btn plain" href={row.url} target="_blank" rel="noopener noreferrer">Open on {SITE[post.platform]}</a>}
              <Button look="quiet" onClick={() => setReply(post)}>Draft a reply</Button>
              <label className="today-check"><input type="checkbox" aria-label={`Answered: ${post.title}`} checked={done} onChange={(e) => void tick(post.id, e.target.checked)} />Done</label>
            </span>
          </li>
        );
      })}</ul>
      {reply && <Sheet title="Draft a reply" onClose={() => setReply(null)}><Reply post={reply} /></Sheet>}
    </section>
  );
}

/** `text` is the reply in the box, `id` the job that is writing a new one, `sending` before that job has a number. */
interface Draft { comment: string; text: string | null; id: number | null; sending: boolean; error: string }
const EMPTY: Draft = { comment: "", text: null, id: null, sending: false, error: "" };

function Reply({ post }: { post: Post }) {
  const slug = useSlug(), engine = useEngine(), start = useStartJob(), cancel = useCancelJob(), toast = useToast();
  const { value: { comment, text, id, sending, error }, set } = useKept(["reply", slug, post.id], EMPTY);
  const put = (part: Partial<Draft>) => set((old) => ({ ...old, ...part }));
  const { job, gone, trouble } = useJob(id), busy = sending || id !== null;
  useEffect(() => { // the words move into the draft once, so they stay when the job leaves the list
    if (gone) put({ id: null, error: "That reply is gone. Ask for it again." });
    else if (job && !isBusy(job)) put(job.status === "done" ? { id: null, text: String(job.result.reply ?? "") } : { id: null, error: job.error });
  }, [job, gone]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!engine.data) return engine.error ? <p role="alert">{engine.error.message}</p> : <p role="status">Loading</p>;
  if (!engine.data.ready) return <p>{engine.data.reason} <Link to={`/${slug}/settings`}>Open Settings</Link></p>;
  return (
    <form className="today-import" onSubmit={async (e) => {
      e.preventDefault();
      if (busy) return;
      put({ sending: true, error: "" });
      try { put({ sending: false, id: (await start.mutateAsync({ kind: "reply", input: { post_id: post.id, comment: comment.trim() } })).id }); }
      catch (err) { put({ sending: false }); toast.fail(err); }
    }}>
      <Field label="The comment"><textarea className="input" rows={3} maxLength={2000} value={comment} onChange={(e) => put({ comment: e.target.value })} /></Field>
      <div className="today-acts">
        <Button type="submit" look={text === null ? "main" : "quiet"} disabled={!comment.trim() || busy}>Suggest a reply</Button>
        {id !== null && <Button look="plain" onClick={() => { cancel.mutate(id, { onError: toast.fail }); put({ id: null }); }}>Stop</Button>}
      </div>
      {busy && <p role="status">{trouble ? "Soonfeed could not look for the reply. Trying again." : job?.progress || "Writing a reply"}</p>}
      {error && <p className="today-error" role="alert">{error}</p>}
      {text !== null && (
        <>
          <Field label="Suggested reply" hint="Made from your facts. Read it, then post it yourself."><textarea className="input" rows={4} value={text} readOnly={busy} onChange={(e) => put({ text: e.target.value })} /></Field>
          <Button onClick={async () => { if (await copyText(text)) toast.say("Reply copied"); else toast.fail(new Error("It could not be copied. Select it and copy it by hand.")); }}>Copy the reply</Button>
        </>
      )}
    </form>
  );
}

export function Tested({ rows }: { rows: { post: Post; row: TestedRow }[] }) {
  const slug = useSlug();
  if (!rows.length) return null;
  return (
    <section aria-labelledby="today-tested">
      <h2 id="today-tested">What you tried</h2>
      <ul className="today-rows today-tested">{rows.map(({ post, row }) => (
        <li key={post.id}>
          <Link to={`/${slug}/write/${post.id}`}>{post.title}</Link>
          <span>Tried: {row.tests}</span>
          {happened(row).map((line) => <span key={line} className="small muted">{line}</span>)}
        </li>
      ))}</ul>
    </section>
  );
}

/** Moving never approves: it only gives the post the next free day at one of your usual times. `run` saves unsaved words first. */
export function NextSlot({ post, run }: { post: Post; run?: (fn: () => Promise<unknown>) => Promise<void> }) {
  const slug = useSlug(), actions = usePostActions(), toast = useToast();
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const move = async () => {
    const slot = await api<{ local_date: string; local_time: string; tz: string }>(projectPath(slug, `/posts/${post.id}/next-slot`));
    await actions.update(post.id, slot);
    toast.say(`Moved to ${fmtDay(slot.local_date)}, ${slot.local_time}`);
  };
  // it also stands in a sheet, which covers messages at the bottom of the page; once the sheet is closed, that is where the reason goes
  const failed = (e: unknown) => (here.current ? setError(e instanceof Error ? e.message : "That didn't work.") : toast.fail(e));
  const go = () => { setBusy(true); setError(""); void (run ? run(move) : move().catch(failed)).finally(() => setBusy(false)); };
  return <><Button look="quiet" disabled={busy} onClick={go}>Move to the next free time</Button>{error && <p className="today-error" role="alert">{error}</p>}</>;
}

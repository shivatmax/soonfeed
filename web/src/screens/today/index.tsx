/** Today: one answer first, then what needs you, what is coming, numbers to add and a place to drop an idea. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { ApiError, api, projectPath } from "@/lib/api";
import { usePostActions, usePosts, useProject, useSlug } from "@/lib/data";
import { useCancelJob, useJobs, isBusy } from "@/lib/jobs";
import { useNow } from "@/lib/now";
import { localDate, zoneCity } from "@/lib/time";
import type { Post } from "@/lib/types";
import { NewPost } from "@/shell/Shell";
import { PageHead } from "@/shell/PageHead";
import { Button, Failed, Field, Loading, Sheet, useToast } from "@/ui";
import { PostChip } from "@/ui/PostChip";
import { type CommentRow, Comments, NextSlot, Tested, type TestedRow } from "./After";
import { GoLiveButton } from "./GoLive";
import { headline, type Medians, mediansLine, type Need, needsYou, next48 } from "./logic";
import { type Due, ImportButton, NumbersList, restartWords } from "./Numbers";
import { PasteLink } from "./PasteLink";
import "./today.css";

interface Summary { numbers_due: Due[]; medians: Medians; comments?: CommentRow[]; tested?: TestedRow[] }

export default function Today() {
  const slug = useSlug(), posts = usePosts(), project = useProject(), now = useNow();
  const summary = useQuery({
    queryKey: ["p", slug, "today", posts.data?.map((p) => `${p.id}.${p.version}`).join()],
    queryFn: () => api<Summary>(projectPath(slug, "/today")), enabled: !!posts.data, placeholderData: (old) => old,
  });
  if (posts.error) return <Failed what="Today" error={posts.error} retry={() => posts.refetch()} />;
  if (!posts.data || !project.data) return <Loading />;
  const all = posts.data, tz = project.data.tz;
  if (!all.length) return <FirstSteps />;

  const top = headline(all, now, tz), needs = needsYou(all), coming = next48(all, now);
  const due = (summary.data?.numbers_due ?? []).flatMap((d) => { const post = all.find((p) => p.id === d.post_id); return post ? [{ post, due: d }] : []; });
  const withPost = <T extends { post_id: number }>(rows: T[] = []) => rows.flatMap((row) => { const post = all.find((p) => p.id === row.post_id); return post ? [{ post, row }] : []; });
  return (
    <div className="today">
      <PageHead title="Today" lead={top.act === "kit" || top.act === "none" ? top.text : waiting(needs.length, coming.length)}>
        {top.post && top.act === "kit" && <GoLiveButton post={top.post} look="main" />}
        <Link className="btn quiet" to={`/${slug}/then`}>See my feed later</Link>
      </PageHead>

      <section className="today-needs" aria-labelledby="today-needs">
        <h2 id="today-needs">Needs you{needs.length ? ` (${needs.length})` : ""}</h2>
        {needs.length ? <ul className="today-list">{needs.map((n) => <NeedRow key={n.post.id} need={n} first={n.post.id === top.post?.id} />)}</ul> : <p className="today-none">Nothing is waiting on you.</p>}
      </section>

      <Comments rows={withPost(summary.data?.comments)} />

      <section className="today-next" aria-labelledby="today-next">
        <h2 id="today-next">Next two days</h2>
        {coming.length ? <ul className="today-list">{coming.map((p) => (
          <li key={p.id}>
            <PostChip post={p} showDay={localDate(Date.parse(p.scheduled_at!), tz) !== localDate(now, tz)} roomy />
            {(p.state === "planned" || p.state === "handed_over") && <span className="today-acts"><GoLiveButton post={p} look="quiet" /></span>}
          </li>))}</ul> : <p className="today-none">No posts in the next two days.</p>}
        {coming.length > 0 && <p className="small muted">Times are {zoneCity(tz)}. <a href={`/api${projectPath(slug, "/alarms.ics")}`} download>Add alarms to your calendar</a></p>}
      </section>

      <div className="today-side">
        <Jobs />
        <IdeaBox />
        <section className="today-measure" aria-labelledby="today-measure">
          <div className="today-title"><h2 id="today-measure">Numbers to add</h2><ImportButton /></div>
          {summary.error ? <p className="muted" role="alert">{restartWords(summary.error)}</p>
            : !summary.data ? <Loading rows={1} />
            : <>
                {due.length ? <NumbersList due={due} /> : <p className="muted">No numbers are due.</p>}
                <p>{mediansLine(summary.data.medians)}</p>
              </>}
        </section>
        <Tested rows={withPost(summary.data?.tested)} />
      </div>
    </div>
  );
}

/** The line under the headline: how much is left today. */
const waiting = (needs: number, coming: number) =>
  `${needs ? `${needs} ${needs === 1 ? "post needs" : "posts need"} you` : "Nothing is waiting on you"}${coming ? `, and ${coming} ${coming === 1 ? "goes" : "go"} out in the next two days` : ""}.`;

/** The one button that moves a post forward. */
function Direct({ post, act, main }: { post: Post; act: string; main?: boolean }) {
  const slug = useSlug(), go = useNavigate(), look = main ? "main" : "quiet";
  const [sheet, setSheet] = useState<"" | "time" | "link">("");
  if (act === "none") return null;
  if (act === "kit") return <GoLiveButton post={post} look={look} />;
  if (act === "open" || act === "pick") return <Button look={look} className={act === "open" && !main ? "today-open" : ""} onClick={() => go(`/${slug}/write/${post.id}`)}>{act === "pick" ? "Pick an option" : "Open"}</Button>;
  return (
    <span className="today-acts">
      {act === "time" && <Button look={look} onClick={() => setSheet("time")}>Pick a new time</Button>}
      <Button look={act === "link" ? look : "quiet"} onClick={() => setSheet("link")}>Paste the link</Button>
      {sheet === "time" && <Sheet title="Pick a new time" onClose={() => setSheet("")}><div className="today-new-time"><NextSlot post={post} /><p className="muted">or pick it yourself</p><NewTime post={post} done={() => setSheet("")} /></div></Sheet>}
      {sheet === "link" && <Sheet title="Paste the link" onClose={() => setSheet("")}><p>{post.title}</p><PasteLink post={post} done={() => setSheet("")} /></Sheet>}
    </span>
  );
}

function NewTime({ post, done }: { post: Post; done: () => void }) {
  const actions = usePostActions(), toast = useToast(), now = useNow();
  const [day, setDay] = useState(""), [time, setTime] = useState(post.local_time ?? ""), [error, setError] = useState("");
  return (
    <form className="today-import" onSubmit={async (e) => {
      e.preventDefault();
      setError("");
      try { await actions.update(post.id, { local_date: day, local_time: time }); toast.say("New time saved"); done(); }
      catch (err) { setError(err instanceof Error ? err.message : "That didn't work."); }
    }}>
      <Field label="Day"><input className="input" type="date" required min={localDate(now, post.tz)} value={day} onChange={(e) => setDay(e.target.value)} /></Field>
      <Field label={`Time (${zoneCity(post.tz)})`}><input className="input" type="time" required value={time} onChange={(e) => setTime(e.target.value)} /></Field>
      {error && <p className="today-error" role="alert">{error}</p>}
      <Button type="submit" disabled={!day || !time}>Save new time</Button>
    </form>
  );
}

function NeedRow({ need: { post }, first }: { need: Need; /** The one to do first: it gets the main button. */ first: boolean }) {
  const act = post.state === "idea" ? "pick" : post.state === "missed" ? "time" : post.status === "handed_over" ? "link" : "open";
  return (
    <li>
      <PostChip post={post} showDay roomy />
      <span className="today-acts"><Direct post={post} act={act} main={first} /></span>
    </li>
  );
}

function Jobs() {
  const jobs = useJobs(), cancel = useCancelJob(), toast = useToast();
  const busy = jobs.data?.filter(isBusy) ?? [];
  if (!busy.length) return null;
  return (
    <section aria-labelledby="today-jobs">
      <h2 id="today-jobs">Working now</h2>
      <ul className="today-rows" role="status">{busy.map((j) => (
        <li key={j.id} className="today-job"><span>{j.progress || (j.status === "queued" ? `Waiting to start: ${j.kind.replace(/[_-]/g, " ")}` : j.kind.replace(/[_-]/g, " "))}</span>
          <Button look="plain" onClick={() => cancel.mutate(j.id, { onError: toast.fail })}>Stop</Button></li>
      ))}</ul>
    </section>
  );
}

function IdeaBox() {
  const slug = useSlug(), qc = useQueryClient(), toast = useToast();
  const [title, setTitle] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  return (
    <form className="today-idea" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true); setError("");
      try {
        await api(projectPath(slug, "/ideas"), { json: { title: title.trim(), body: "" } });
        setTitle("");
        toast.say("Saved to Ideas");
        void qc.invalidateQueries({ queryKey: ["p", slug, "ideas"] });
      } catch (err) {
        setError(err instanceof ApiError && err.status === 404 ? "Ideas can't be saved yet. Restart Soonfeed and try again." : err instanceof Error ? err.message : "That didn't work.");
      } finally { setBusy(false); }
    }}>
      <h2><label htmlFor="today-idea">Got an idea?</label></h2>
      <div className="today-idea-row">
        <input id="today-idea" className="input" placeholder="One feature or moment" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        <Button look="quiet" type="submit" disabled={busy || !title.trim()}>Add</Button>
      </div>
      {error && <p className="today-error" role="alert">{error}</p>}
    </form>
  );
}

function FirstSteps() {
  const slug = useSlug();
  return (
    <div className="today today-first">
      <PageHead title="Start with three things" lead="Do them in any order. Nothing is ever posted for you." />
      <ol className="today-steps">
        <li><h2>Tell it the facts</h2><p>What your project is and what is true today. Drafts only use what is written there.</p><Link className="btn" to={`/${slug}/library/memory`}>Write the facts</Link></li>
        <li><h2>Write a post</h2><p>One for LinkedIn or X. You approve it, and you post it.</p><NewPost label="Write a post" look="quiet" /></li>
        <li><h2>See your feed early</h2><p>Pick a later day and see both feeds as they will be.</p><Link className="btn quiet" to={`/${slug}/then`}>See your feed</Link></li>
      </ol>
    </div>
  );
}

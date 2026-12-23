import { type FormEvent, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useProject, usePostActions, useSlug } from "@/lib/data";
import { isBusy, type Job, useCancelJob, useJobDone, useJobs, useStartJob } from "@/lib/jobs";
import { useKept } from "@/lib/kept";
import { useNow } from "@/lib/now";
import { SITE } from "@/lib/states";
import { age, fmtDay, localDate } from "@/lib/time";
import type { Platform } from "@/lib/types";
import { PageHead } from "@/shell/PageHead";
import { Button, Failed, Field, Icon, IconButton, Loading, Menu, PlatformMark, Segmented, Sheet, useToast } from "@/ui";
import { type Idea, type Source, useEngine, splitWhy, useFeeds, useIdeaActions, useIdeas, useSources, useVoiceActions, type Written } from "./api";
import { type Answers, Questions, said } from "./Questions";
import { Suggestion } from "./Voice";
import "./ideas.css";

const PLATFORMS: Platform[] = ["linkedin", "x"];

/** The newest job of one kind, with what to do when it ends. */
function useLatest(kind: string, done: (j: Job) => void) {
  const jobs = useJobs(kind);
  useJobDone(jobs.data, done);
  return jobs.data?.[0];
}

function Progress({ job, what, onClose }: { job: Job | undefined; what: string; onClose?: () => void }) {
  const cancel = useCancelJob(), toast = useToast();
  if (!job) return null;
  if (isBusy(job)) return (
    <div className="ideas-job" role="status">
      <span className="ideas-pulse" aria-hidden="true" />
      <p><strong>{what}</strong> <span className="muted">{job.progress}</span></p>
      <Button look="quiet" disabled={cancel.isPending} onClick={() => cancel.mutate(job.id, { onError: toast.fail })}>Cancel</Button>
    </div>
  );
  if (job.status !== "error") return null;
  return <div className="ideas-job bad" role="alert"><p><strong>{what} didn't finish.</strong> {job.error}</p>{onClose && <IconButton label="Close message" onClick={onClose}><Icon name="close" /></IconButton>}</div>;
}

const saving = new Map<string, Promise<unknown>>(); // one save at a time per idea, also when its sheet closed and opened again

const NOTHING: Answers = {};
/** The answers for one idea. They are forgotten only once they are saved. */
function useAnswers(idea: number) {
  const slug = useSlug(), typed = useKept<Answers>(["answers", slug, idea], NOTHING), voice = useVoiceActions(), key = `${slug}/${idea}`;
  const save = async () => {
    const sent = new Set<string>();
    for (;;) {
      const list = said(typed.now()).filter((a) => !sent.has(a.question)).slice(0, 8); // the server takes 8 at a time
      if (!list.length) return sent.size;
      list.forEach((a) => sent.add(a.question));
      await voice.story(idea, list);
      typed.set((now) => Object.fromEntries(Object.entries(now).filter(([q, a]) => !list.some((s) => s.question === q && s.answer === a))));
    }
  };
  const keep = () => {
    const mine = (saving.get(key) ?? Promise.resolve()).then(save, save);
    const end = () => { if (saving.get(key) === mine) saving.delete(key); };
    saving.set(key, mine);
    mine.then(end, end);
    return mine;
  };
  return { answers: typed.value, change: (a: Answers) => typed.set(() => a), keep };
}

/** The questions, then (with an engine) where to write for. Without `onStart` it only keeps the answers. */
function WriteSheet({ idea, ready, onClose, onStart }: { idea: Idea; ready: boolean; onClose: () => void; onStart?: (platforms: Platform[]) => void }) {
  const [on, setOn] = useState<Platform[]>(PLATFORMS), [busy, setBusy] = useState(false);
  const { answers, change, keep } = useAnswers(idea.id), toast = useToast(), gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  const failed = (e: unknown) => toast.fail(new Error(`Your answers are not saved yet, but they are still in the questions. ${e instanceof Error ? e.message : ""}`.trim()));
  const kept = (n: number) => { if (n) toast.say("Your answers are saved"); };
  // closing saves what was typed: nothing a person wrote is thrown away
  const close = () => { gone.current = true; onClose(); keep().then(kept, failed); };
  const submit = () => {
    setBusy(true);
    keep().then((n) => {
      if (gone.current) return kept(n); // closed while saving: they changed their mind about writing
      if (onStart) return onStart(on);
      onClose();
      kept(n);
    }, (e) => { if (!gone.current) { setBusy(false); failed(e); } }); // closing tries again, and says so itself
  };
  return (
    <Sheet title={onStart ? "Write 3 options" : "A few questions"} onClose={close}>
      <p className="ideas-sheet-title">{idea.title}</p>
      <Questions ideaId={idea.id} engine={ready} answers={answers} onChange={change} />
      {onStart && (
        <>
          <fieldset className="ideas-platforms">
            <legend>Where for?</legend>
            {PLATFORMS.map((p) => (
              <label key={p}><input type="checkbox" checked={on.includes(p)} onChange={(e) => setOn(PLATFORMS.filter((x) => (x === p ? e.target.checked : on.includes(x))))} /><span aria-hidden="true" className="ideas-mark"><PlatformMark platform={p} /></span> {SITE[p]}</label>
            ))}
          </fieldset>
          <p className="small muted">Takes a few minutes. Each option is checked against your facts. Nothing is approved or posted.</p>
        </>
      )}
      <Button look="soft" disabled={busy || (!!onStart && !on.length) || (!onStart && !said(answers).length)} onClick={submit}>{onStart ? "Write" : "Save answers"}</Button>
    </Sheet>
  );
}

function EditSheet({ idea, onClose }: { idea: Idea; onClose: () => void }) {
  const [title, setTitle] = useState(idea.title), [body, setBody] = useState(idea.body), actions = useIdeaActions(), toast = useToast();
  return (
    <Sheet title="Edit idea" onClose={onClose}>
      <form className="ideas-form" onSubmit={(e) => { e.preventDefault(); actions.edit(idea.id, { title, body }).then(onClose, toast.fail); }}>
        <Field label="Idea"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} required /></Field>
        <Field label="Notes"><textarea className="input" rows={6} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
        <Button look="soft" type="submit">Save</Button>
      </form>
    </Sheet>
  );
}

function Results({ job, onClose }: { job: Job | undefined; onClose: () => void }) {
  const slug = useSlug();
  const made = (job?.status === "done" ? (job.result.posts as Written[] | undefined) : undefined) ?? [];
  if (!made.length) return null;
  return (
    <section className="ideas-results" aria-label="Your new options">
      <header><h3>Your options are ready</h3><IconButton label="Close list" onClick={onClose}><Icon name="close" /></IconButton></header>
      <ul>{made.map((p) => (
        <li key={p.id}>
          <Link to={`/${slug}/write/${p.id}`}>
            <PlatformMark platform={p.platform} />
            <span>Option {p.label}{p.angle && `: ${p.angle}`}</span>
            <span className="small muted">{[p.recommended && "Suggested", !p.passed && "Check it closely"].filter(Boolean).join(". ")}</span>
          </Link>
        </li>
      ))}</ul>
    </section>
  );
}

function IdeaItem({ idea, ready, busy, onWrite, onAsk, onEdit }: { idea: Idea; ready: boolean; busy: boolean; onWrite: () => void; onAsk: () => void; onEdit: () => void }) {
  const actions = useIdeaActions(), posts = usePostActions(), toast = useToast(), go = useNavigate(), slug = useSlug(), tz = useProject().data?.tz;
  const byHand = (platform: Platform) => posts.create(platform, { title: idea.title.slice(0, 200), idea_id: idea.id }).then((p) => go(`/${slug}/write/${p.id}`), toast.fail);
  const set = (status: Idea["status"]) => actions.edit(idea.id, { status }).then(() => status === "dropped" && toast.say("Idea dropped", { label: "Undo", run: () => actions.edit(idea.id, { status: idea.status }) }), toast.fail);
  const { notes, why } = splitWhy(idea.body), added = Date.parse(idea.created);
  // the band says where the idea came from; its colour says where the idea stands
  return (
    <li className={`ideas-idea ${idea.status}`}>
      <p className="ideas-band">
        <span>{idea.source ? <>From <a href={idea.source.url} target="_blank" rel="noopener noreferrer">{idea.source.site}</a></> : tz && added ? `Added ${fmtDay(localDate(added, tz))}` : "Idea"}</span>
        <strong>{idea.status === "used" ? "Written" : idea.status === "dropped" ? "Dropped" : "Not written yet"}</strong>
      </p>
      <div className="ideas-idea-text">
        <h3>{idea.title}</h3>
        {notes && <p className="muted ideas-notes">{notes}</p>}
        {why && <p className="ideas-notes"><strong>Why now:</strong> {why}</p>}
      </div>
      <div className="ideas-row ideas-acts">
        {ready && <Button look="soft" disabled={busy} onClick={onWrite}>Write 3 options</Button>}
        <Menu label={ready ? `More for ${idea.title}` : `Write ${idea.title} yourself`} className={ready ? "btn icon plain" : "btn soft"} align={ready ? "end" : "start"}
          trigger={ready ? <Icon name="more" /> : <>Write it yourself<span className="ideas-marks" aria-hidden="true">{PLATFORMS.map((p) => <PlatformMark key={p} platform={p} size={18} />)}</span></>}>
          {PLATFORMS.map((p) => <button key={p} type="button" role="menuitem" onClick={() => byHand(p)}><PlatformMark platform={p} /> Write {p === "x" ? "an" : "a"} {SITE[p]} post yourself</button>)}
          <button type="button" role="menuitem" onClick={onAsk}><Icon name="you" size={20} /> Answer a few questions</button>
          <button type="button" role="menuitem" onClick={onEdit}><Icon name="edit" size={20} /> Edit</button>
          {idea.status === "dropped"
            ? <button type="button" role="menuitem" onClick={() => set("new")}><Icon name="undo" size={20} /> Bring back</button>
            : <button type="button" role="menuitem" onClick={() => set("dropped")}><Icon name="trash" size={20} /> Drop</button>}
        </Menu>
      </div>
    </li>
  );
}

function SourceCard({ s, onPost }: { s: Source; onPost: () => void }) {
  const actions = useIdeaActions(), toast = useToast(), now = useNow();
  const facts = [s.published_at && age(Date.parse(s.published_at), now, "linkedin"), s.score != null && `${s.score} ${s.kind === "github" ? "stars" : "points"}`, s.comments != null && `${s.comments} comments`].filter(Boolean);
  // many excerpts open with the title again
  const more = (s.excerpt.startsWith(s.title) ? s.excerpt.slice(s.title.length) : s.excerpt).trim();
  return (
    <li className="ideas-card">
      <p className="ideas-band"><strong>{s.site === "x" ? "X" : s.site}</strong><span>{facts.join(", ")}</span></p>
      <div className="ideas-idea-text">
        <h3><a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a></h3>
        {more && <p className="ideas-excerpt muted">{more}</p>}
        {s.why && <p className="small">{s.why}</p>}
        {s.talk && s.talk !== s.url && <a className="ideas-talk small" href={s.talk} target="_blank" rel="noopener noreferrer">Read the discussion</a>}
      </div>
      <div className="ideas-row ideas-acts">
        <Button look="soft" onClick={onPost}>Make a post</Button>
        <Button look="plain" aria-pressed={s.saved} onClick={() => actions.mark(s.id, { saved: !s.saved }).catch(toast.fail)}><Icon name={s.saved ? "check" : "star"} size={20} />{s.saved ? "Saved" : "Save"}</Button>
        <Button look="plain" onClick={() => actions.mark(s.id, { dismissed: true }).then(() => toast.say("Dismissed", { label: "Undo", run: () => actions.mark(s.id, { dismissed: false }) }), toast.fail)}>Dismiss</Button>
      </div>
    </li>
  );
}

function Watching() {
  const project = useProject(), feeds = useFeeds(), actions = useIdeaActions(), toast = useToast();
  const [topic, setTopic] = useState(""), [url, setUrl] = useState(""), [busy, setBusy] = useState("");
  const topics = project.data?.topics ?? [];
  const addTopic = (e: FormEvent) => {
    e.preventDefault();
    const t = topic.trim();
    if (!t || topics.includes(t)) return;
    actions.topics([...topics, t]).then(() => setTopic(""), toast.fail);
  };
  const send = (kind: "link" | "feed") => {
    if (!url.trim()) return;
    setBusy(kind);
    (kind === "link" ? actions.link(url.trim()) : actions.follow(url.trim()))
      .then(() => { setUrl(""); toast.say(kind === "link" ? "Link saved" : "Feed added"); }, toast.fail)
      .finally(() => setBusy(""));
  };
  return (
    <details className="ideas-watching" open={project.data ? topics.length === 0 : undefined}>
      <summary>Topics, links and feeds</summary>
      <div className="ideas-watching-body">
        <form className="ideas-add" onSubmit={addTopic}>
          <Field label="Add a topic"><input className="input" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="note taking" maxLength={80} /></Field>
          <Button type="submit" look="quiet">Add topic</Button>
        </form>
        {topics.length > 0 && <ul className="ideas-chips" aria-label="Topics">{topics.map((t) => (
          <li key={t}><span>{t}</span><IconButton label={`Remove topic ${t}`} onClick={() => actions.topics(topics.filter((x) => x !== t)).catch(toast.fail)}><Icon name="close" size={18} /></IconButton></li>
        ))}</ul>}
        <form className="ideas-add" onSubmit={(e) => { e.preventDefault(); send("link"); }}>
          <Field label="Add a link or a feed" hint="A public page, or an RSS or Atom feed. Never LinkedIn or X."><input className="input" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/feed.xml" /></Field>
          <div className="ideas-row">
            <Button type="submit" look="quiet" disabled={!!busy}>{busy === "link" ? "Reading" : "Save link"}</Button>
            <Button look="quiet" disabled={!!busy} onClick={() => send("feed")}>{busy === "feed" ? "Reading" : "Follow feed"}</Button>
          </div>
        </form>
        {feeds.error && <Failed what="Your feeds" error={feeds.error} retry={() => feeds.refetch()} />}
        {!!feeds.data?.length && <ul className="ideas-feeds" aria-label="Feeds">{feeds.data.map((f) => (
          <li key={f.url}><span>{f.title}</span><IconButton label={`Stop following ${f.title}`} onClick={() => actions.unfollow(f.url).catch(toast.fail)}><Icon name="close" size={18} /></IconButton></li>
        ))}</ul>}
      </div>
    </details>
  );
}

export default function Ideas() {
  const slug = useSlug(), toast = useToast(), actions = useIdeaActions(), start = useStartJob();
  const [q, setQ] = useState(""), [show, setShow] = useState<"all" | "saved">("all"), [dropped, setDropped] = useState(false);
  const [title, setTitle] = useState(""), [writing, setWriting] = useState<Idea | null>(null), [editing, setEditing] = useState<Idea | null>(null), [asking, setAsking] = useState<Idea | null>(null);
  const [closed, setClosed] = useState<number[]>([]);
  const results = useRef<HTMLDivElement>(null);
  const ideas = useIdeas(), sources = useSources(q, show === "saved"), engine = useEngine();
  const ready = engine.data?.ready ?? false;

  const research = useLatest("research", (j) => {
    void actions.refresh("sources");
    if (j.status !== "done") return;
    const r = j.result as { new: number; failed: { source: string; error: string }[] };
    toast.say(r.new ? `${r.new} new ${r.new === 1 ? "item" : "items"}` : "Nothing new this time");
  });
  const suggest = useLatest("ideas", (j) => { void actions.refresh("ideas"); if (j.status === "done") toast.say(`${(j.result.added as number[]).length} ideas added`); });
  const write = useLatest("write", () => { void actions.refresh("ideas"); void actions.refresh("posts"); results.current?.scrollIntoView?.({ block: "nearest" }); });
  const run = (kind: string, input: object) => start.mutate({ kind, input }, { onError: toast.fail });
  const failed = research?.status === "done" ? (research.result.failed as { source: string; error: string }[] | undefined) ?? [] : [];
  const open = (j?: Job) => (j && !closed.includes(j.id) ? j : undefined);
  const close = (j?: Job) => () => j && setClosed((c) => [...c, j.id]);
  const writeBusy = !!write && isBusy(write);

  const list = ideas.data?.filter((i) => dropped || i.status !== "dropped") ?? [];
  const droppedCount = ideas.data?.filter((i) => i.status === "dropped").length ?? 0;
  const quickAdd = (e: FormEvent) => { e.preventDefault(); if (title.trim()) actions.add(title).then(() => setTitle(""), toast.fail); };
  const fromSource = (s: Source) => actions.add(s.title, s.excerpt, s.id).then((i) => { if (ready && !writeBusy) setWriting(i); else toast.say("Added to your ideas"); }, toast.fail);

  return (
    <div className="ideas-screen">
      <PageHead title="Ideas" lead={ready ? "Note a moment, or ask for ideas built from your facts." : "Note a moment before it slips away. Write it when you are ready."}>
        {ready && <Button disabled={!!suggest && isBusy(suggest)} onClick={() => run("ideas", {})}><Icon name="ideas" size={20} />Suggest ideas</Button>}
      </PageHead>

      <form className="ideas-quick" onSubmit={quickAdd}>
        <label htmlFor="ideas-new-idea">What could you post about?</label>
        <div>
          <input id="ideas-new-idea" className="input" aria-label="New idea" placeholder="One feature or moment" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
          <Button type="submit" look={ready ? "soft" : "main"}><Icon name="plus" size={20} />Add</Button>
        </div>
      </form>
      <Suggestion />

      <div ref={results} className="ideas-stack">
        <Progress job={open(suggest)} what="Suggesting ideas" onClose={close(suggest)} />
        <Progress job={open(write)} what="Writing options" onClose={close(write)} />
        <Results job={open(write)} onClose={close(write)} />
      </div>

      <section className="ideas-mine" aria-labelledby="ideas-mine-h">
        <header className="ideas-head">
          <h2 id="ideas-mine-h">Your ideas{list.length ? ` (${list.length})` : ""}</h2>
          {droppedCount > 0 && <Button look="plain" aria-pressed={dropped} onClick={() => setDropped(!dropped)}>{dropped ? "Hide dropped" : `Show dropped (${droppedCount})`}</Button>}
        </header>
        {ideas.isLoading ? <Loading /> : ideas.error ? <Failed what="Your ideas" error={ideas.error} retry={() => ideas.refetch()} />
          : !list.length ? <div className="ideas-empty"><h3>No ideas yet</h3><p>Type one line in the box above. A question someone asked you, a bug you fixed, a small win: any of them will do.</p></div>
          : <ul className="ideas-list">{list.map((i) => <IdeaItem key={i.id} idea={i} ready={ready} busy={writeBusy} onWrite={() => setWriting(i)} onAsk={() => setAsking(i)} onEdit={() => setEditing(i)} />)}</ul>}
      </section>

      <section className="ideas-new" aria-labelledby="ideas-new-h">
        <header className="ideas-head">
          <h2 id="ideas-new-h">What's new</h2>
          <Button look="quiet" disabled={!!research && isBusy(research)} onClick={() => run("research", {})}><Icon name="search" size={20} />Look for new</Button>
        </header>
        <Progress job={open(research)} what="Looking" onClose={close(research)} />
        {failed.length > 0 && open(research) && (
          <div className="ideas-job bad" role="status">
            <p>{failed.map((f) => <span key={f.source}><strong>{f.source}</strong>: {f.error} </span>)}</p>
            <IconButton label="Close message" onClick={close(research)}><Icon name="close" /></IconButton>
          </div>
        )}
        <div className="ideas-tools">
          <div className="ideas-filter">
            <input className="input" type="search" aria-label="Search what's new" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
            <Segmented label="Show" value={show} onChange={setShow} options={[{ value: "all", label: "All" }, { value: "saved", label: "Saved" }]} />
          </div>
          <Watching />
        </div>
        {sources.isLoading ? <Loading /> : sources.error ? <Failed what="What's new" error={sources.error} retry={() => sources.refetch()} />
          : !sources.data?.length ? <div className="ideas-empty"><h3>{q || show === "saved" ? "Nothing matches" : "Nothing here yet"}</h3><p>{q || show === "saved" ? "Try other words, or show all." : "Add a topic or a feed, then look for new."}</p></div>
          : <ul className="ideas-cards">{sources.data.map((s) => <SourceCard key={s.id} s={s} onPost={() => void fromSource(s)} />)}</ul>}
      </section>

      {engine.data && !ready && (
        <section className="ideas-engine" aria-label="Writing engine">
          <p><strong>No AI is writing for you, and that is fine.</strong> Note ideas here and write the posts yourself. {engine.data.reason}</p>
          <Link className="btn quiet" to={`/${slug}/settings`}>Engine settings</Link>
        </section>
      )}
      {engine.error && <Failed what="The engine setting" error={engine.error} retry={() => engine.refetch()} />}

      {asking && <WriteSheet idea={asking} ready={ready} onClose={() => setAsking(null)} />}
      {writing && <WriteSheet idea={writing} ready={ready} onClose={() => setWriting(null)} onStart={(platforms) => { run("write", { idea_id: writing.id, platforms, count: 3 }); setWriting(null); }} />}
      {editing && <EditSheet idea={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

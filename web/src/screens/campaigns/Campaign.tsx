import { draggable, dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { type FormEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { postMs, usePostActions, usePosts, useProject, useSequences, useSlug } from "@/lib/data";
import { useNow } from "@/lib/now";
import { minutesIn } from "@/lib/parts";
import { SITE } from "@/lib/states";
import { dayDiff, fmtDay, localDate, localTime, zoneCity } from "@/lib/time";
import type { Platform, Post, Sequence } from "@/lib/types";
import { FeedPost } from "@/previews";
import { Button, Empty, Failed, Field, Icon, IconButton, Loading, Menu, PlatformMark, Segmented, Sheet, StateBadge, useToast } from "@/ui";
import { SkyHead } from "@/shell/Sky";
import { HourLine } from "@/ui/HourLine";
import { PostChip } from "@/ui/PostChip";
import { handAgain } from "../calendar/useMove";
import { useCampaignActions } from "./api";
import { canSwap, days, delayWord, fixed, gaps, leadWords, liesFlat, minGap, moving, newSlot, nextUp, posts as postsWord, reach, slot, split, swapChanges, thenAt } from "./logic";

type Ask =
  | { kind: "gap"; post: Post; gap: number; min: number }
  | { kind: "all" }
  | { kind: "add"; prev?: Post; next?: Post }
  | { kind: "rename" | "template" | "delete" };

export default function CampaignView({ id }: { id: number }) {
  const slug = useSlug(), sequences = useSequences(), posts = usePosts(), project = useProject();
  const failed = sequences.error ?? posts.error ?? project.error;
  const back = <Link className="camp-back" to={`/${slug}/campaigns`}><Icon name="back" size={18} />Campaigns</Link>;
  if (!sequences.data || !posts.data || !project.data) {
    return <>
      <SkyHead title="Campaign" />
      {back}
      {failed ? <Failed what="This campaign" error={failed} retry={() => { void sequences.refetch(); void posts.refetch(); void project.refetch(); }} /> : <Loading />}
    </>;
  }
  const seq = sequences.data.find((s) => s.id === id);
  if (!seq) return <><SkyHead title="Campaign" />{back}<Empty title="That campaign isn't here">It may have been deleted. Its posts are still in your calendar.</Empty></>;
  return <Line seq={seq} all={posts.data} back={back} />;
}

function Line({ seq, all, back }: { seq: Sequence; all: Post[]; back: ReactNode }) {
  const slug = useSlug(), go = useNavigate(), project = useProject().data!, actions = usePostActions(), toast = useToast(), now = useNow();
  const [body, width] = useWidth();
  const { mine, placed, loose } = split(all, seq.id);
  const between = gaps(placed);
  const first = placed[0] ? slot(placed[0])!.date : null;
  const [ask, setAsk] = useState<Ask | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const busy = useRef(false);
  const preview = useRef<HTMLElement>(null);
  const selected = mine.find((p) => p.id === chosen) ?? placed.find((p) => p.scheduled_at && Date.parse(p.scheduled_at) >= now) ?? placed[0] ?? loose[0];

  const select = (p: Post) => {
    setChosen(p.id);
    if (window.matchMedia?.("(max-width: 699px)").matches) requestAnimationFrame(() => preview.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };

  /** Moves by whole days and offers the opposite move. */
  const shift = async (by: number, fromPostId?: number) => {
    const run = async (n: number) => { try { return await actions.shift(seq.id, n, fromPostId); } catch (e) { await actions.refresh(); throw e; } };
    const before = mine, moved = await run(by);
    toast.say(`Moved ${postsWord(moved.length)} ${days(Math.abs(by))} ${by > 0 ? "later" : "earlier"}.`, { label: "Undo", run: async () => handAgain(actions, before, await run(-by)) });
  };

  /** Two neighbours change places in time. If the second half fails the first is put back, as it was. */
  const exchange = async (a: Post, b: Post) => {
    const [one, two] = swapChanges(a, b);
    const first = await actions.update(one![0], one![1]);
    try { return [first, await actions.update(two![0], two![1])]; }
    catch (e) { await actions.update(one![0], two![1]).then((p) => handAgain(actions, [a], [p])).catch(() => {}); await actions.refresh(); throw e; }
  };
  const swap = async (a: Post, b: Post) => {
    if (busy.current) return;
    if (!canSwap(a, b, Date.now())) return toast.say("Those two can't swap. Posted and missed posts stay where they are.");
    busy.current = true;
    try {
      await exchange(a, b);
      toast.say("Swapped their days and times.", {
        label: "Undo",
        run: async () => handAgain(actions, [a, b], await exchange({ ...a, local_date: b.local_date, local_time: b.local_time, tz: b.tz }, { ...b, local_date: a.local_date, local_time: a.local_time, tz: a.tz })),
      });
    } catch (e) { toast.fail(e); } finally { busy.current = false; }
  };
  const swapRef = useRef(swap);
  swapRef.current = swap;
  const onDrop = useCallback((from: number, to: number) => {
    const i = placedRef.current.findIndex((p) => p.id === from), j = placedRef.current.findIndex((p) => p.id === to);
    if (Math.abs(i - j) === 1) void swapRef.current(placedRef.current[i]!, placedRef.current[j]!);
    else if (i >= 0 && j >= 0) toast.say("Drag onto the post next to it.");
  }, [toast]);
  const placedRef = useRef(placed);
  placedRef.current = placed;

  const stops = placed.map((p) => ({ key: p.id, ms: postMs(p)!, platform: p.platform, post: p }));
  const flat = liesFlat(stops, width), beside = !flat && width >= 620;
  const todo = nextUp(placed, loose);
  const coming = placed.find((p) => !fixed(p) && postMs(p)! >= now);
  const seeAt = (p: Post | undefined) => { if (p) void go(`/${slug}/then?at=${thenAt(postMs(p)!)}`); };
  const next = coming && { ms: postMs(coming)!, tz: project.tz, onSun: () => seeAt(coming), sunLabel: `The next post goes out at ${localTime(postMs(coming)!, project.tz)}. See your feed then` };

  const stop = (p: Post, i: number) => {
    const at = slot(p)!, prev = placed[i - 1], after = placed[i + 1];
    // beside the date when the line stands up; its own row, away from the line, when it lies flat
    const tools = (
      <div className="camp-order">
        {flat && prev && <IconButton label={`Add a post before ${p.title}`} onClick={() => setAsk({ kind: "add", prev, next: p })}><Icon name="plus" size={18} /></IconButton>}
        {!fixed(p) && placed.length > 1 && <>
          <IconButton label={`Move earlier: ${p.title}`} disabled={!prev || !canSwap(p, prev, now)} onClick={() => void swap(p, prev!)}><span className={flat ? "camp-arrow" : "camp-arrow camp-up"}><Icon name={flat ? "back" : "down"} size={18} /></span></IconButton>
          <IconButton label={`Move later: ${p.title}`} disabled={!after || !canSwap(p, after, now)} onClick={() => void swap(p, after!)}><span className="camp-arrow"><Icon name={flat ? "next" : "down"} size={18} /></span></IconButton>
        </>}
      </div>
    );
    return (
      <Node post={p} selected={p.id === selected?.id} roomy={!flat} onSelect={select} onDrop={onDrop} after={flat ? tools : null}>
        <div className="camp-day"><b>Day {dayDiff(first!, at.date) + 1}</b><span>{fmtDay(at.date)}</span>{!flat && tools}</div>
      </Node>
    );
  };
  const daysBetween = (id: number) => {
    const i = placed.findIndex((p) => p.id === id), p = placed[i]!, prev = placed[i - 1]!, gap = between[i - 1] ?? 0;
    const words = gap ? `+${days(gap)}` : "same day";
    return (
      <>
        {!fixed(p) && p.scheduled_at
          ? <button type="button" className="camp-gap-btn" aria-label={`Gap before ${p.title}: ${words}. Change`} onClick={() => setAsk({ kind: "gap", post: p, gap, min: minGap(prev, p) })}>{words}</button>
          : <span className="camp-gap-still">{words}</span>}
        {!flat && <IconButton label={`Add a post before ${p.title}`} onClick={() => setAsk({ kind: "add", prev, next: p })}><Icon name="plus" size={18} /></IconButton>}
      </>
    );
  };

  return (
    <>
      <SkyHead title={seq.name} lead={leadWords(mine, placed, todo?.post ?? null)} at={next}>
        {!mine.length ? <Button onClick={() => setAsk({ kind: "add" })}>Add the first post</Button>
          : todo ? <Button onClick={() => void go(`/${slug}/write/${todo.post.id}`)}>{todo.label}</Button>
          : placed.length > 0 && <Button onClick={() => seeAt(coming ?? placed[0])}>See it in your feed</Button>}
      </SkyHead>

      <div className="camp-tools">
        {back}
        <div className="camp-bar">
          <Button look="quiet" disabled={!moving(mine).length} onClick={() => setAsk({ kind: "all" })}>Shift all…</Button>
          <Button look="dark" onClick={() => setAsk({ kind: "add", prev: placed[placed.length - 1] })}><Icon name="plus" size={18} />Post</Button>
          <Menu label="Campaign actions" trigger={<Icon name="more" />}>
            <button type="button" role="menuitem" onClick={() => setAsk({ kind: "rename" })}>Rename and notes</button>
            <button type="button" role="menuitem" onClick={() => setAsk({ kind: "template" })} disabled={!placed.length}>Save as template</button>
            <button type="button" role="menuitem" className="danger" onClick={() => setAsk({ kind: "delete" })}>Delete campaign</button>
          </Menu>
        </div>
      </div>
      {seq.notes && <p className="camp-notes">{seq.notes}</p>}

      {!mine.length && <Empty title="No posts yet">Add posts one by one, a few days apart.</Empty>}

      {mine.length > 0 && (
        <div ref={body} className={`camp-body ${beside ? "camp-split" : ""} ${flat ? "camp-flat" : ""}`}>
          <div className="camp-col">
            {placed.length > 0 && (
              <section className="camp-line" aria-label="Posts in order">
                <HourLine tz={project.tz} from={reach(stops)[0]} to={reach(stops)[1]} between={(_, right) => <div className="camp-between">{daysBetween(Number(right.key))}</div>}
                  stops={stops.map((s, i) => ({ key: s.key, ms: s.ms, platform: s.platform, card: stop(s.post, i) }))} />
              </section>
            )}
            {loose.length > 0 && (
              <section className="camp-loose">
                <h2>Not placed yet</h2>
                <ul>
                  {loose.map((p) => (
                    <li key={p.id} className={p.id === selected?.id ? "camp-on" : ""}>
                      <PostChip post={p} onOpen={select} />
                      {!fixed(p) && <Button look="quiet" onClick={() => actions.update(p.id, newSlot(placed[placed.length - 1], undefined, localDate(Date.now(), project.tz))).then(() => setChosen(p.id), toast.fail)}>Put on the line</Button>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
          {selected && <Preview ref_={preview} post={selected} slug={slug} profiles={project.profiles} projectTz={project.tz} now={now} />}
        </div>
      )}

      {ask && <Dialogs ask={ask} seq={seq} mine={mine} shift={shift} onClose={() => setAsk(null)} onAdded={setChosen} />}
    </>
  );
}

/** How wide an element is, so the page can tell whether the line will lie flat in it. */
function useWidth() {
  const [el, setEl] = useState<HTMLElement | null>(null), [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [el]);
  return [setEl, width] as const;
}

function Node({ post, selected, roomy, onSelect, onDrop, children, after }: { after: ReactNode; post: Post; selected: boolean; roomy: boolean; onSelect: (p: Post) => void; onDrop: (from: number, to: number) => void; children: ReactNode }) {
  const [card, setCard] = useState<HTMLElement | null>(null);
  const [over, setOver] = useState(false);
  const can = !fixed(post) && !!post.scheduled_at;
  useEffect(() => {
    if (!card || !can) return;
    const a = draggable({ element: card, getInitialData: () => ({ camp: post.id }) });
    const b = dropTargetForElements({
      element: card,
      canDrop: ({ source }) => typeof source.data.camp === "number" && source.data.camp !== post.id,
      onDragEnter: () => setOver(true), onDragLeave: () => setOver(false),
      onDrop: ({ source }) => { setOver(false); onDrop(source.data.camp as number, post.id); },
    });
    return () => { a(); b(); };
  }, [card, can, post.id, onDrop]);
  return (
    <div className={`camp-node ${selected ? "camp-on" : ""} ${over ? "camp-over" : ""}`} aria-current={selected || undefined}>
      {children}
      <PostChip post={post} onOpen={onSelect} dragHandleRef={setCard} roomy={roomy} />
      {after}
    </div>
  );
}

function Preview({ post, slug, profiles, projectTz, now, ref_ }: { post: Post; slug: string; profiles: Parameters<typeof FeedPost>[0]["profiles"]; projectTz: string; now: number; ref_: React.Ref<HTMLElement> }) {
  const at = slot(post), ms = postMs(post);
  const rest = post.parts.slice(1), after = minutesIn(post.parts);
  return (
    <section ref={ref_} className="camp-preview" aria-label="Chosen post">
      <header>
        <p><PlatformMark platform={post.platform} /><time>{at ? `${fmtDay(at.date)} ${at.time}` : "No day yet"}{at && post.tz !== projectTz ? ` ${zoneCity(post.tz)}` : ""}</time><StateBadge state={post.state} /></p>
        <div className="camp-bar">
          <Link className="btn dark" to={`/${slug}/write/${post.id}`}>Open</Link>
          {ms !== null && <Link className="btn quiet" to={`/${slug}/then?at=${thenAt(ms)}`}>See it in the future</Link>}
        </div>
      </header>
      {post.note && <p className="camp-brief"><b>What this post should do</b> {post.note}</p>}
      <FeedPost platform={post.platform} parts={post.parts.slice(0, 1)} profiles={profiles} slug={slug} postedMs={null} atMs={now} hideReplies />
      {rest.length > 0 && (
        <ol className="camp-after" aria-label="What follows">
          {rest.map((part, i) => (
            <li key={part.id ?? i}>
              <p className="small muted">{part.role === "first_comment" ? "First comment" : "Reply"}, {delayWord(after[i + 1]!)}</p>
              <p className="camp-after-text">{part.text || "Nothing written yet"}</p>
              {part.media.length > 0 && <p className="small muted">{part.media.length === 1 ? "1 file" : `${part.media.length} files`} attached</p>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Dialogs({ ask, seq, mine, shift, onClose, onAdded }: { ask: Ask; seq: Sequence; mine: Post[]; shift: (by: number, from?: number) => Promise<void>; onClose: () => void; onAdded: (id: number) => void }) {
  const slug = useSlug(), go = useNavigate(), actions = usePostActions(), campaigns = useCampaignActions(), toast = useToast(), tz = useProject().data!.tz;
  const [gap, setGap] = useState(ask.kind === "gap" ? String(ask.gap) : "1");
  const [way, setWay] = useState<"later" | "earlier">("later");
  const [name, setName] = useState(seq.name);
  const [notes, setNotes] = useState(seq.notes);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async (job: () => Promise<unknown>) => {
    setBusy(true); setError("");
    try { await job(); onClose(); } catch (e) { setError(e instanceof Error ? e.message : "That didn't work."); setBusy(false); }
  };
  const form = (title: string, go_: string, job: () => Promise<unknown>, body: ReactNode, off = false, look: "main" | "danger" = "main") => (
    <Sheet title={title} onClose={onClose}>
      <form className="camp-form" onSubmit={(e: FormEvent) => { e.preventDefault(); if (!off) void run(job); }}>
        {body}
        {error && <p className="camp-error" role="alert">{error}</p>}
        <div className="camp-acts"><Button look="quiet" onClick={onClose}>Cancel</Button><Button type="submit" look={look} disabled={busy || off}>{go_}</Button></div>
      </form>
    </Sheet>
  );
  const effect = (list: Post[], by: number) => {
    const handed = list.filter((p) => p.status === "handed_over").length;
    return (
      <div role="status">
        <p>{by ? `${postsWord(list.length)} will move ${days(Math.abs(by))} ${by > 0 ? "later" : "earlier"}.` : "Nothing moves."}</p>
        {by !== 0 && handed > 0 && <p className="camp-warn">{handed === 1 ? "1 was" : `${handed} were`} handed over. Update the time in the site's scheduler too.</p>}
      </div>
    );
  };

  if (ask.kind === "gap") {
    const n = Number(gap), ok = gap !== "" && Number.isInteger(n) && n >= ask.min && n - ask.gap <= 365;
    const by = ok ? n - ask.gap : 0, list = moving(mine, ask.post.id);
    return form("Change the gap", by ? `Move ${postsWord(list.length)}` : "Move", () => shift(by, ask.post.id), <>
      <Field label={`Days before ${ask.post.title}`} error={ok ? "" : `Use a whole number, ${ask.min} or more.`}><input className="input" type="number" inputMode="numeric" min={ask.min} max={ask.gap + 365} value={gap} onChange={(e) => setGap(e.target.value)} autoFocus /></Field>
      {effect(list, by)}
    </>, !by);
  }
  if (ask.kind === "all") {
    const n = Number(gap), ok = Number.isInteger(n) && n >= 1 && n <= 365, by = ok ? (way === "later" ? n : -n) : 0, list = moving(mine);
    return form("Shift all", by ? `Move ${postsWord(list.length)}` : "Move", () => shift(by), <>
      <Segmented label="Direction" value={way} onChange={setWay} options={[{ value: "later", label: "Later" }, { value: "earlier", label: "Earlier" }]} />
      <Field label="Days"><input className="input" type="number" inputMode="numeric" min={1} max={365} value={gap} onChange={(e) => setGap(e.target.value)} /></Field>
      {effect(list, by)}
      <p className="small muted">Posts already out stay where they are.</p>
    </>, !by);
  }
  if (ask.kind === "add") {
    const at = newSlot(ask.prev, ask.next, localDate(Date.now(), tz));
    const add = (platform: Platform) => run(async () => { const p = await actions.create(platform, { sequence_id: seq.id, ...at }); onAdded(p.id); });
    return (
      <Sheet title="Add a post" onClose={onClose}>
        <div className="camp-form">
          <p>It goes on {fmtDay(at.local_date)} at {at.local_time}. You can move it afterwards.</p>
          {error && <p className="camp-error" role="alert">{error}</p>}
          <div className="camp-acts">{(["linkedin", "x"] as const).map((p) => <Button key={p} look="quiet" disabled={busy} onClick={() => void add(p)}><PlatformMark platform={p} size={18} />{SITE[p]} post</Button>)}</div>
        </div>
      </Sheet>
    );
  }
  if (ask.kind === "rename") {
    return form("Rename and notes", "Save", () => campaigns.change(seq.id, { name, notes }), <>
      <Field label="Name"><input className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Notes"><textarea className="input" rows={5} maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
    </>, !name.trim());
  }
  if (ask.kind === "template") {
    return form("Save as template", "Save template", async () => {
      const t = await campaigns.saveAsTemplate(seq.id, name);
      toast.say(t.left_out ? `Saved. ${postsWord(t.left_out)} without a day left out.` : "Saved as a template.");
    }, <>
      <p>Keeps the days, times, platforms, post names and notes. None of the post text.</p>
      <Field label="Template name"><input className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></Field>
    </>, !name.trim());
  }
  return form("Delete campaign", "Delete campaign", async () => {
    await campaigns.remove(seq.id);
    toast.say("Campaign deleted. Its posts stayed.", { label: "Undo", run: async () => { await campaigns.restore(seq.id); void go(`/${slug}/campaigns/${seq.id}`); } });
    void go(`/${slug}/campaigns`);
  },
    <p>Deletes the campaign {seq.name}. Its posts stay, with their days and words.</p>, false, "danger");
}

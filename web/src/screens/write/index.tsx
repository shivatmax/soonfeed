/** Write: the words, how they look in the feed, and when they go out. The next step is at the top (in a bar on a phone). */
import { useQueryClient } from "@tanstack/react-query";
import { type ComponentType, type CSSProperties, type KeyboardEvent, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Link, useBlocker, useNavigate, useParams } from "react-router";
import { api, projectPath } from "@/lib/api";
import { keys, type PostActions, postMs, usePostActions, usePosts, useProject, useSequences, useSlug } from "@/lib/data";
import { useMedia } from "@/lib/media";
import { useNow } from "@/lib/now";
import { isField } from "@/lib/shortcuts";
import { SITE } from "@/lib/states";
import { useTheme } from "@/lib/theme";
import { localTime, zoneCity } from "@/lib/time";
import type { Asset, Finding, Post, Project } from "@/lib/types";
import { DeviceFrame, FeedPost } from "@/previews";
import { setView } from "../then/live";
import { SIZES, useDevice } from "../then/size";
import { PageHead } from "@/shell/PageHead";
import { Button, copyText, Empty, Failed, Icon, Loading, Menu, PlatformMark, Segmented, Sheet, StateBadge, useToast } from "@/ui";
import { NextSlot } from "../today/After";
import { Range } from "./Range";
import { fitMedia, MEDIA_MAX, Picker, ref, toMedia } from "./Media";
import { blank, type DPart, insertAt, mergeUp, move, removeAt, replaceFirstLine, smartSplit, splitAt, toggleBold } from "./ops";
import { ticks } from "./checks";
import { countFor, limitFor, PartCard, type PartHandlers, partName } from "./PartCard";
import { Compare, Improve, LETTERS, type Look, Openings, OtherDetails, Versions, WhySheet } from "./Panels";
import { Checklist, GoesOut, moment } from "./Side";
import { DraftStore, type Snap } from "./store";
import "./write.css";

/* The "going live" kit belongs to the Today screen; this works before that file exists. */
const kits = import.meta.glob<{ GoLiveButton: ComponentType<{ post: Post }> }>("../today/GoLive.tsx");
const kit = Object.values(kits)[0];
const GoLive = kit ? lazy(() => kit().then((m) => ({ default: m.GoLiveButton }))) : null;

export default function Write() {
  const id = Number(useParams().id), posts = usePosts(), project = useProject(), slug = useSlug();
  const post = posts.data?.find((p) => p.id === id);
  if (project.data && post) return <Editor key={`${slug}/${id}`} post={post} all={posts.data!} project={project.data} />;
  const loading = posts.isPending || project.isPending, failed = posts.error ?? project.error;
  return (
    <div className="write">
      <PageHead title={loading ? "Opening the post" : failed ? "Write" : "Post not found"} className="write-head" />
      {loading ? <Loading rows={4} /> : failed ? <Failed what="This post" error={failed} retry={() => { void posts.refetch(); void project.refetch(); }} />
        : <Empty title="This post isn't here" action={<Link className="btn" to={`/${slug}/calendar`}>Open the calendar</Link>}>It may have been deleted.</Empty>}
    </div>
  );
}

/** Why Approve can't be pressed, in words; null when it can. */
export function approveBlock(post: Post, s: Pick<Snap, "draft" | "status">): string | null {
  const { parts } = s.draft, x = post.platform === "x";
  if (s.status === "conflict") return "Choose which version to keep first.";
  if (s.status === "error") return "Your changes aren't saved yet.";
  if (post.state === "missed") return "Its time has passed. Pick a new day and time.";
  if (!parts.some((p) => p.role === "body" && p.text.trim()) && !parts[0]?.media.length) return "Write something first.";
  for (const [i, p] of parts.entries()) {
    const name = partName(parts, i, post.platform);
    if (countFor(post.platform, p.text) > limitFor(post.platform, p.role)) return `${name} is over the limit.`;
    if (p.media.some((m) => m.asset?.kind === "image" && !m.alt_text.trim())) return `Add alt text to the picture in ${name.toLowerCase()}.`;
    if (p.media.length > MEDIA_MAX[post.platform]) return `${name} has too many files. ${x ? "X takes 4" : "LinkedIn takes 20"}.`;
    if (p.media.length > 1 && p.media.some((m) => m.asset?.kind === "video")) return `${name}: a video goes alone.`;
  }
  // The server's findings describe the saved words, so they only count once those are what's on screen.
  if (s.status === "saved") { const hard = post.checks.findings.find((f) => f.severity === "hard"); if (hard) return hard.message; }
  return null;
}

/** How far the on-screen keyboard reaches up. */
function useKeyboard(): number {
  const [h, setH] = useState(0);
  useEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    const on = () => setH(Math.max(0, Math.round(window.innerHeight - v.height - v.offsetTop)));
    v.addEventListener("resize", on); v.addEventListener("scroll", on);
    return () => { v.removeEventListener("resize", on); v.removeEventListener("scroll", on); };
  }, []);
  return h;
}

function useDraft(post: Post, actions: PostActions) {
  const qc = useQueryClient(), slug = useSlug();
  const [store] = useState(() => new DraftStore(post, actions, slug, () => qc.getQueryData<Post[]>(keys.posts(slug))?.find((p) => p.id === post.id)));
  store.actions = actions;
  const snap = useSyncExternalStore(store.subscribe, store.get);
  useEffect(() => store.receive(post), [store, post]);
  useEffect(() => {
    store.start();
    const hide = () => { if (document.visibilityState === "hidden") void store.flush(); };
    const leave = () => void store.flush();
    const warn = (e: BeforeUnloadEvent) => { if (store.unsaved()) { void store.flush(); e.preventDefault(); e.returnValue = ""; } };
    document.addEventListener("visibilitychange", hide); window.addEventListener("pagehide", leave); window.addEventListener("beforeunload", warn);
    return () => { document.removeEventListener("visibilitychange", hide); window.removeEventListener("pagehide", leave); window.removeEventListener("beforeunload", warn); void store.flush(); };
  }, [store]);
  return [store, snap] as const;
}

function Editor({ post, all, project }: { post: Post; all: Post[]; project: Project }) {
  const slug = useSlug(), go = useNavigate(), toast = useToast(), actions = usePostActions(), qc = useQueryClient(), now = useNow();
  const [store, s] = useDraft(post, actions);
  const { draft } = s, platform = post.platform, readOnly = post.status === "published";
  const wordsOff = readOnly && store.wrote(post); // it went out while someone was writing
  const phone = useMedia("(max-width: 699px)"), keyboard = useKeyboard(), appTheme = useTheme();
  const [pane, setPane] = useState<"write" | "preview">("write");
  const device = useDevice(); // the same choice as in Feed
  const [theme, setTheme] = useState<"light" | "dark">(appTheme);
  const [picker, setPicker] = useState<{ k: string; cover?: number } | null>(null);
  const [sheet, setSheet] = useState<"why" | "compare" | "other" | null>(null);
  const [uploading, setUploading] = useState(0), [busy, setBusy] = useState(false);
  const areas = useRef(new Map<string, HTMLTextAreaElement>()), dayInput = useRef<HTMLInputElement>(null);
  const look: Look = { profiles: project.profiles, theme, device };
  const register = useCallback((k: string, el: HTMLTextAreaElement | null) => { if (el) areas.current.set(k, el); else areas.current.delete(k); }, []);

  useLayoutEffect(() => {
    const f = s.focus, el = f && areas.current.get(f.k);
    if (el) { el.focus(); el.setSelectionRange(f.start, f.end); }
  }, [s.focus]);

  const blocker = useBlocker(({ currentLocation, nextLocation }) => currentLocation.pathname !== nextLocation.pathname && (store.get().status === "error" || store.get().status === "conflict"));

  /* ---- changes to parts */
  const setParts = (fn: (p: DPart[]) => DPart[], opts?: Parameters<DraftStore["edit"]>[1]) => store.edit((d) => { const parts = fn(d.parts); return parts === d.parts ? d : { ...d, parts }; }, opts);
  const patch = (k: string, fn: (p: DPart) => DPart, key?: string) => setParts((ps) => ps.map((p) => (p.k === k ? fn(p) : p)), { key });
  const at = (k: string, pos: number) => ({ k, start: pos, end: pos });
  const caretIn = (k: string) => { const el = areas.current.get(k); return el ? { k, start: el.selectionStart, end: el.selectionEnd } : undefined; };

  const attach = (k: string, media: ReturnType<typeof toMedia>[]) => {
    const part = store.get().draft.parts.find((p) => p.k === k);
    if (!part) { toast.say("That post was removed. The files are in the library."); return; }
    const { take, refused } = fitMedia(part.media, media, platform);
    if (refused) toast.fail(new Error(refused));
    if (take.length) patch(k, (p) => ({ ...p, media: [...p.media, ...fitMedia(p.media, take, platform).take] }));
  };
  const upload = async (files: File[]) => {
    const done: Asset[] = [];
    setUploading((n) => n + files.length);
    for (const file of files) {
      try {
        const form = new FormData();
        form.append("file", file, file.name || "pasted.png");
        done.push(await api<Asset>(projectPath(slug, "/assets"), { form }));
      } catch (e) { toast.fail(e); }
      finally { setUploading((n) => n - 1); }
    }
    void qc.invalidateQueries({ queryKey: keys.assets(slug) });
    return done;
  };
  const setCover = (k: string, i: number, a: Asset) => patch(k, (p) => ({ ...p, media: p.media.map((m, j) => (j === i ? { ...m, poster_asset_id: a.id, poster: ref(a) } : m)) }));

  const on: PartHandlers = {
    text: (k, text, caret) => {
      const old = store.get().draft.parts.find((p) => p.k === k)?.text ?? "";
      store.edit((d) => ({ ...d, parts: d.parts.map((p) => (p.k === k ? { ...p, text } : p)) }), { key: `text:${k}`, before: at(k, Math.max(0, Math.min(old.length, caret - (text.length - old.length)))) });
    },
    split: (i, pos) => { const parts = splitAt(store.get().draft.parts, i, pos); setParts(() => parts, { before: at(draft.parts[i]!.k, pos), after: at(parts[i + 1]!.k, 0) }); },
    merge: (i) => { const m = mergeUp(store.get().draft.parts, i); setParts(() => m.parts, { before: at(draft.parts[i]!.k, 0), after: at(m.k, m.at) }); },
    add: (i) => {
      const parts = store.get().draft.parts, p = blank();
      const where = platform === "x" ? i + 1 : parts.length;
      setParts((ps) => insertAt(ps, where, p), { before: caretIn(parts[i]!.k), after: at(p.k, 0) });
    },
    remove: (i) => {
      const gone = store.get().draft.parts[i]!, name = partName(draft.parts, i, platform);
      setParts((ps) => removeAt(ps, i));
      toast.say(`${name} removed`, { label: "Undo", run: () => setParts((ps) => (ps.some((p) => p.k === gone.k) ? ps : insertAt(ps, Math.min(i, ps.length), gone))) });
    },
    move: (from, to) => setParts((ps) => move(ps, from, to)),
    thread: (i) => {
      const p = store.get().draft.parts[i]!, chunks = smartSplit(p.text);
      const next = chunks.map((c, j): DPart => (j === 0 ? { ...p, text: c.text } : { ...blank(), text: c.text, joint: c.joint }));
      setParts((ps) => [...ps.slice(0, i), ...next, ...ps.slice(i + 1)], { before: caretIn(p.k), after: at(next[next.length - 1]!.k, next[next.length - 1]!.text.length) });
    },
    bold: (k, start, end) => {
      const b = toggleBold(store.get().draft.parts.find((p) => p.k === k)!.text, start, end);
      setParts((ps) => ps.map((p) => (p.k === k ? { ...p, text: b.text } : p)), { before: { k, start, end }, after: { k, start: b.start, end: b.end } });
    },
    delay: (k, min) => patch(k, (p) => ({ ...p, delay_min: min }), `delay:${k}`),
    media: (k, media, key) => patch(k, (p) => ({ ...p, media }), key),
    removeMedia: (k, i) => {
      const gone = store.get().draft.parts.find((p) => p.k === k)!.media[i]!;
      patch(k, (p) => ({ ...p, media: p.media.filter((_, j) => j !== i) }));
      toast.say("File removed from the post", { label: "Undo", run: () => patch(k, (p) => (p.media.some((m) => m.asset_id === gone.asset_id) ? p : { ...p, media: [...p.media.slice(0, i), gone, ...p.media.slice(i)] })) });
    },
    files: (k, files) => void upload(files).then((a) => a.length && attach(k, a.map(toMedia))),
    pick: (k, cover) => setPicker({ k, cover }),
    frame: (k, i, f) => void upload([f]).then(([a]) => a && setCover(k, i, a)),
  };

  /* ---- actions on the post: the words are saved first */
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      if (!(await store.settle())) { toast.fail(new Error("Your changes aren't saved yet, so nothing else was done.")); return; }
      await fn();
      if (done) toast.say(done);
    } catch (e) { toast.fail(e); }
    finally { setBusy(false); }
  };
  const blocked = approveBlock(post, s);
  const canApprove = post.status === "draft" || post.status === "idea";
  const approve = () => { if (canApprove && !blocked && !busy) void run(() => actions.approve(post.id), "Approved. Nothing is posted until you do it."); };
  const use = (id: number) => void run(async () => { await actions.pick(id); setSheet(null); go(`/${slug}/write/${id}`); }, "That one is the draft now.");
  const remove = () => void run(async () => {
    store.drop();
    try { await actions.remove(post.id); } catch (e) { store.drop(false); throw e; }
    go(`/${slug}/calendar`);
    toast.say("Post deleted", { label: "Undo", run: async () => { await actions.restore(post.id); go(`/${slug}/write/${post.id}`); } });
  });

  const keydown = (e: KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey, t = e.target as HTMLElement;
    if (!mod || t.closest("dialog") || readOnly) return;
    // a field that isn't part of the draft keeps the browser's own undo
    if (e.key.toLowerCase() === "z") { if (isField(t) && !t.closest("[data-draft]")) return; e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo(); }
    else if (e.key === "Enter" && e.shiftKey) { e.preventDefault(); approve(); }
  };

  /* ---- findings beside their parts */
  const whereIs = (f: Finding) => {
    if (f.part !== null && f.part < draft.parts.length) return f.part;
    const q = f.quote.toLowerCase();
    return q ? draft.parts.findIndex((p) => p.text.toLowerCase().includes(q)) : -1;
  };
  const found = post.checks.findings.map((f) => ({ f, i: whereIs(f) }));
  const showQuote = (f: Finding, i: number) => {
    const part = draft.parts[i < 0 ? 0 : i]!, el = areas.current.get(part.k);
    if (!el) return;
    setPane("write");
    el.focus();
    const start = f.quote ? part.text.toLowerCase().indexOf(f.quote.toLowerCase()) : -1;
    if (start >= 0) el.setSelectionRange(start, start + f.quote.length);
    el.scrollIntoView?.({ block: "center" });
  };

  const options = useMemo(() => (post.option_group ? all.filter((p) => p.option_group === post.option_group && p.platform === platform).sort((a, b) => a.id - b.id) : []), [all, post.option_group, platform]);
  const hasComment = draft.parts.some((p) => p.role === "first_comment");
  const savedWord = s.status === "saving" ? "Saving" : s.status === "saved" ? "Saved" : "Not saved";
  const ms = postMs(post), { clock, day } = moment(post, ms);
  const city = post.tz !== project.tz ? ` ${zoneCity(post.tz)}` : "";
  const when = clock ? `${day}, ${clock}${city}` : day || (readOnly ? "date unknown" : "no time yet");
  const feedAt = (t: number) => go(`/${slug}/then?at=${new Date(t).toISOString()}`);
  const title = draft.title || draft.parts[0]?.text.trim().split("\n")[0] || "Untitled post";
  const toTime = () => { setPane("write"); requestAnimationFrame(() => { dayInput.current?.scrollIntoView?.({ block: "center" }); dayInput.current?.focus(); }); };
  const approved = post.status === "approved" || post.status === "handed_over";

  // the one next step, at the top (or in the bar on a phone)
  const act = canApprove ? (
    <>
      {post.state === "missed" ? <Button onClick={toTime}>Pick a new time</Button>
        : <Button disabled={!!blocked || busy} aria-describedby={blocked ? "write-blocked" : undefined} onClick={approve}><Icon name="check" size={20} />Approve</Button>}
      {blocked && <span id="write-blocked" className="write-blocked">{blocked}</span>}
    </>
  ) : approved ? (GoLive && <Suspense fallback={<span className="small">Loading</span>}><GoLive post={post} /></Suspense>)
    : post.status === "skipped" ? <Button disabled={busy} onClick={() => void run(() => actions.update(post.id, { status: "draft" }), "Back in drafts")}>Bring back</Button>
    : ms !== null && <Button onClick={() => feedAt(ms + 60_000)}>See it in the feed</Button>;

  const tools = (
    <div className="write-tools-end">
      <span className={`write-saved small ${s.status}`} role="status">{savedWord}</span>
      {!readOnly && (
        <>
          <Button look="plain" className="icon" aria-label="Undo" title="Undo" disabled={!s.canUndo} onClick={store.undo}><Icon name="undo" size={20} /></Button>
          <Button look="plain" className="icon write-redo" aria-label="Redo" title="Redo" disabled={!s.canRedo} onClick={store.redo}><Icon name="undo" size={20} /></Button>
        </>
      )}
      <Button look="quiet" onClick={() => setSheet("why")}>Why</Button>
      <Menu label="More for this post" trigger={<Icon name="more" />}>
        <button type="button" role="menuitem" onClick={() => void run(async () => { const p = await actions.duplicate(post.id); go(`/${slug}/write/${p.id}`); }, "Duplicated")}>Duplicate</button>
        {!readOnly && post.status !== "skipped" && <button type="button" role="menuitem" onClick={() => void run(() => actions.update(post.id, { status: "skipped" }), "Set aside")}>Set aside</button>}
        {readOnly && <button type="button" role="menuitem" onClick={() => void run(() => api(projectPath(slug, `/posts/${post.id}/gold`), { method: "POST" }), "Kept as gold, for how you sound")}>Keep as gold</button>}
        <button type="button" role="menuitem" className="danger" onClick={remove}>Delete</button>
      </Menu>
    </div>
  );

  const list = ticks(post, draft.parts), whole = found.filter((x) => x.i < 0).map((x) => x.f), marked = found.filter((x) => x.i >= 0);

  return (
    <div className="write" data-pane={pane} onKeyDown={keydown}>
      <PageHead className="write-head" title={<span title={title}>{title}</span>}
        back={post.status === "idea" ? { to: `/${slug}/drafts`, label: "Drafts" } : { to: `/${slug}/calendar`, label: "Calendar" }}
        lead={<span className="write-lead"><PlatformMark platform={platform} size={22} /><span>{SITE[platform]}, {when}</span>{(post.state !== "needs" || !post.needs.length) && <StateBadge state={post.state} />}{post.needs.length > 0 && <ul className="write-needs" aria-label="Needs you">{post.needs.map((n) => <li key={n} className="badge needs"><Icon name="you" size={15} />{n}</li>)}</ul>}</span>}>
        {!phone && <>{tools}{act}</>}
      </PageHead>

      {(phone || options.length > 1) && <div className="write-tools">
        {options.length > 1 && (
          <nav className="write-options" aria-label="Options">
            {options.map((o, i) => <Link key={o.id} to={`/${slug}/write/${o.id}`} aria-current={o.id === post.id ? "page" : undefined}>{LETTERS[i]}{o.why.recommended && <span className="small"> Recommended</span>}</Link>)}
            <Button look="plain" onClick={() => setSheet("compare")}>Compare</Button>
            {(post.status === "idea" || post.status === "skipped") && <Button look="soft" disabled={busy} onClick={() => use(post.id)}>Use this one</Button>}
          </nav>
        )}
        {phone && tools}
      </div>}

      {s.status === "error" && (
        <div className="write-banner bad" role="alert"><span>{s.error} Your words are kept on this page.</span><Button look="quiet" onClick={() => void store.flush()}>Try again</Button></div>
      )}
      {s.status === "conflict" && (
        wordsOff ? (
          <div className="write-banner bad" role="alert"><span>This post went out while you were writing. The words below are yours and are not what was posted.</span>
            <Button look="soft" onClick={async () => { if (await copyText([...draft.parts.map((p) => p.text), ...draft.hooks.filter((h) => h.trim() && !post.hooks.includes(h))].join("\n\n"))) toast.say("Your words are copied"); else toast.fail(new Error("Your words could not be copied. Select them below and copy them by hand.")); }}>Copy my words</Button>
            <Button look="quiet" onClick={() => void store.takePosted()}>Use the posted words</Button>
          </div>
        ) : (
          <div className="write-banner bad" role="alert"><span>This post was changed somewhere else. Your words are still here and nothing was overwritten.</span>
            <Button look="soft" onClick={() => void store.keepMine()}>Keep mine</Button><Button look="quiet" onClick={() => setSheet("other")}>See the other version</Button>
          </div>
        )
      )}
      {post.changed_since_approved && canApprove && <p className="write-banner">Changed since you approved it, so it needs a new yes.</p>}
      {readOnly && (
        <div className="write-banner"><span>Posted on {SITE[platform]}, so the words can't change.</span>
          {/^https:\/\//i.test(post.url) ? <a href={post.url} target="_blank" rel="noopener noreferrer">Open the post</a> : <span className="muted">No link was saved.</span>}
        </div>
      )}

      {phone && <div className="write-switch"><Segmented label="Pane" value={pane} onChange={setPane} options={[{ value: "write", label: "Words" }, { value: "preview", label: "How it looks" }]} /></div>}

      <div className="write-cols">
        <div className="write-words">
          <ol className="write-parts" data-draft>
            {draft.parts.map((p, i) => <PartCard key={p.k} parts={draft.parts} i={i} platform={platform} readOnly={readOnly} on={on} register={register} onFinding={showQuote} findings={found.filter((x) => x.i === i).map((x) => x.f)} />)}
          </ol>
          {!readOnly && platform === "linkedin" && (
            <div className="write-row">
              {!hasComment && <Button look="quiet" onClick={() => { const p = blank("first_comment"); setParts((ps) => insertAt(ps, 1, p), { after: at(p.k, 0) }); }}><Icon name="plus" size={18} />First comment</Button>}
              <Button look="quiet" onClick={() => on.add(draft.parts.length - 1)}><Icon name="plus" size={18} />Reply</Button>
            </div>
          )}
          {uploading > 0 && <p role="status">Uploading {uploading === 1 ? "a file" : `${uploading} files`}</p>}
          <GoesOut post={post} ms={ms} readOnly={readOnly} actions={actions} dayInput={dayInput}>
            {post.state === "missed" && <NextSlot post={post} run={run} />}
            {ms !== null && !readOnly && <Button look="plain" onClick={() => feedAt(ms + 60_000)}><Icon name="then" size={20} />See it in your feed</Button>}
            {approved && (
              <>
                <Button look="quiet" disabled={busy} onClick={() => void run(() => actions.unapprove(post.id), "Back to draft")}>Undo approval</Button>
                <p className="small muted">Changing the words or files takes back the approval.</p>
              </>
            )}
          </GoesOut>
          {!readOnly && <Checklist title={canApprove ? "Before you approve" : "Checks"} list={list} whole={whole} onFinding={(f) => showQuote(f, 0)} marked={marked.length} onMarked={() => showQuote(marked[0]!.f, marked[0]!.i)} />}
          {canApprove && <Improve postId={post.id} disabled={busy} run={run} />}
          <Openings hooks={draft.hooks} parts={draft.parts} platform={platform} look={look} readOnly={readOnly}
            onHooks={(hooks) => store.edit((d) => ({ ...d, hooks }), { key: "hooks" })}
            onUse={(line, hooks) => store.edit((d) => ({ ...d, hooks, parts: d.parts.map((p, j) => (j === 0 ? { ...p, text: replaceFirstLine(p.text, line) } : p)) }))} />
          <Versions post={post} parts={draft.parts} look={look} readOnly={readOnly} onRestore={(rid) => void run(() => actions.restoreRevision(post.id, rid), "Version restored. Undo brings back what you had.")} />
          <Range post={post} />
          <Details post={post} title={draft.title} note={draft.note} readOnly={readOnly} store={store} actions={actions} />
        </div>

        <aside className="write-preview" aria-label="Preview">
          <div className="write-row">
            <Segmented label="Preview size" value={device} onChange={(d) => setView({ device: d })} options={SIZES} />
            <Segmented label="Preview theme" value={theme} onChange={setTheme} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
          </div>
          <div className="write-device">
            <DeviceFrame platform={platform} device={device} theme={theme} profiles={project.profiles} slug={slug} clock={clock ?? localTime(now, post.tz)}>
              <FeedPost platform={platform} parts={draft.parts} profiles={project.profiles} slug={slug} postedMs={postMs(post)} atMs={now} tz={project.tz} device={device} theme={theme} />
            </DeviceFrame>
          </div>
          <p className="small muted">Where the text folds is approximate.</p>
        </aside>
      </div>

      {phone && (
        <div className="write-bar" style={{ "--write-kb": `${keyboard}px` } as CSSProperties} data-keyboard={keyboard > 80 ? "" : undefined}>
          {readOnly ? <span className="write-bar-when"><time>{clock ?? "Posted"}</time><span>{day}</span></span>
            : <button type="button" className="write-bar-when" onClick={toTime} aria-label={`${when}. Change the time`}><time>{clock ?? "No time"}</time><span>{clock ? day : "Set one"}</span></button>}
          {act}
        </div>
      )}

      {picker && (
        <Picker cover={picker.cover !== undefined} taken={draft.parts.find((p) => p.k === picker.k)?.media.map((m) => m.asset_id) ?? []} onClose={() => setPicker(null)}
          onFiles={(files) => { const { k, cover } = picker; void upload(files).then((a) => { if (!a.length) return; if (cover === undefined) attach(k, a.map(toMedia)); else setCover(k, cover, a[0]!); }); }}
          onPick={(a) => { if (picker.cover === undefined) attach(picker.k, a.map(toMedia)); else setCover(picker.k, picker.cover, a[0]!); setPicker(null); }} />
      )}
      {sheet === "why" && <WhySheet post={post} onClose={() => setSheet(null)} />}
      {sheet === "compare" && options.length > 1 && <Compare options={options} current={post.id} look={look} onUse={use} onClose={() => setSheet(null)} />}
      {sheet === "other" && s.other && (
        <Sheet title="The other version" onClose={() => setSheet(null)}>
          <div className="write-why">
            <div className="write-stage"><FeedPost platform={platform} parts={s.other.parts} profiles={project.profiles} slug={slug} postedMs={null} atMs={now} theme={theme} device="phone" /></div>
            <OtherDetails other={s.other} mine={draft} />
            <p className="small muted">Keep mine keeps what you changed and takes the rest from this version.</p>
            <div className="write-row">
              <Button look="soft" onClick={() => { setSheet(null); void store.keepMine(); }}>Keep mine</Button>
              <Button look="quiet" onClick={() => { setSheet(null); store.useTheirs(); toast.say("Using the other version", { label: "Undo", run: store.undo }); }}>Use the other version</Button>
            </div>
          </div>
        </Sheet>
      )}
      {blocker.state === "blocked" && (
        <Sheet title="Leave without saving?" onClose={() => blocker.reset()}>
          <div className="write-why">
            <p>Your latest words aren't on the server. They stay in this browser and come back when you open this post again.</p>
            <div className="write-row"><Button look="soft" onClick={() => blocker.reset()}>Stay</Button><Button look="quiet" onClick={() => blocker.proceed()}>Leave</Button></div>
          </div>
        </Sheet>
      )}
    </div>
  );
}

/** Campaign, title and a private note. */
function Details({ post, title, note, readOnly, store, actions }: { post: Post; title: string; note: string; readOnly: boolean; store: DraftStore; actions: PostActions }) {
  const sequences = useSequences();
  const [error, setError] = useState("");
  return (
    <details className="write-panel write-details" data-draft>
      <summary>Campaign, title and note</summary>
      <label className="field"><span>Campaign</span>
        <select className="input" value={post.sequence_id ?? ""} onChange={(e) => { setError(""); actions.update(post.id, { sequence_id: e.target.value ? Number(e.target.value) : null }).catch((x: Error) => setError(x.message)); }}>
          <option value="">No campaign</option>
          {sequences.data?.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}
        </select>
        {sequences.error && <span className="small write-warn">Campaigns didn't load.</span>}
        {error && <span className="small write-warn" role="alert">{error}</span>}
      </label>
      <label className="field"><span>Title, only for you</span><input className="input" value={title} maxLength={200} placeholder="Taken from the first line" onChange={(e) => store.edit((d) => ({ ...d, title: e.target.value }), { key: "title" })} /></label>
      <label className="field"><span>{readOnly ? "Note on how it did" : "Private note"}</span><textarea className="input" rows={3} maxLength={5000} value={note} onChange={(e) => store.edit((d) => ({ ...d, note: e.target.value }), { key: "note" })} /></label>
    </details>
  );
}

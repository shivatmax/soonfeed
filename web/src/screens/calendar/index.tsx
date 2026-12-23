import { monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { tinykeys } from "tinykeys";
import { postMs, usePostActions, usePosts, useProject, useSequences, useSlug } from "@/lib/data";
import { useMedia } from "@/lib/media";
import { useNow } from "@/lib/now";
import { isTyping } from "@/lib/shortcuts";
import { type DayPart, hourOf, PARTS, partOf } from "@/lib/dayparts";
import { addDays, fmtDayLong, fmtDayMonth, fmtMonth, localDate, localTime } from "@/lib/time";
import type { Platform, Post } from "@/lib/types";
import { PageHead } from "@/shell/PageHead";
import { Button, Empty, Failed, IconButton, Icon, Leaf, Loading, PlatformMark, Segmented, useToast } from "@/ui";
import { addMonths, byDay, daysMap, type Filter, isDay, listGroups, onCalendar, unscheduled, weekDays } from "./build";
import { Card, cellKey, Drag, DropCell } from "./Card";
import { nudge, partClock, partIdOf, placeOnDay, planDrop, shiftDays, type Target, upcomingTime, usualTime } from "./dropRules";
import { type Arrow, type Columns, nextFocus } from "./keys";
import { Month } from "./Month";
import { MovePopover } from "./MovePopover";
import { Peek } from "./Peek";
import { rhythmHints } from "./rhythm";
import { focusPost, undoLast, useMove } from "./useMove";
import { Day, Week } from "./Week";
import "./calendar.css";

type View = "week" | "month" | "list";
const one = <T extends string>(value: string | null, all: readonly T[]): T => (all.includes(value as T) ? (value as T) : all[0]!);

export default function Calendar() {
  const slug = useSlug(), project = useProject(), posts = usePosts(), sequences = useSequences();
  const actions = usePostActions(), moves = useMove(), toast = useToast(), go = useNavigate(), now = useNow();
  const phone = useMedia("(max-width: 699px)"), narrow = useMedia("(max-width: 1279px)");
  const [params, setParams] = useSearchParams();
  const tz = project.data?.tz ?? "UTC", today = localDate(now, tz);
  const view = one<View>(params.get("view"), ["week", "month", "list"]);
  const filter = one<Filter>(params.get("platform"), ["all", "linkedin", "x"]);
  const asked = params.get("week"), anchor = isDay(asked) ? asked : today;

  const change = useCallback((next: Record<string, string | null>) => setParams((p) => {
    const q = new URLSearchParams(p);
    for (const [k, v] of Object.entries(next)) if (v === null) q.delete(k); else q.set(k, v);
    return q;
  }), [setParams]);
  const step = (n: number) => change({ week: view === "month" ? addMonths(anchor, n) : addDays(anchor, 7 * n) });
  const goToday = () => change({ week: null });

  const all = posts.data ?? [];
  const shown = useMemo(() => onCalendar(posts.data ?? [], filter), [posts.data, filter]);
  const hints = useMemo(() => rhythmHints(posts.data ?? [], tz), [posts.data, tz]);
  const days = weekDays(anchor), only = filter === "all" ? null : filter, down = !phone && narrow;
  const map = daysMap(shown, tz), tray = unscheduled(shown, tz);

  /* ---- drag */
  const [drag, setDrag] = useState<{ id: number; over: string | null; copy: boolean } | null>(null);
  const [ask, setAsk] = useState<{ id: number; day: string; time: string; copy: boolean; at: { x: number; y: number } } | null>(null);
  const latest = useRef({ all, tz, moves });
  latest.current = { all, tz, moves };
  useEffect(() => monitorForElements({
    canMonitor: ({ source }) => source.data.type === "cal-post",
    onDragStart: ({ source }) => { setPeek(null); setDrag({ id: source.data.id as number, over: null, copy: false }); },
    onDrag: ({ location }) => {
      const target = location.current.dropTargets[0]?.data.target as Target | undefined;
      const over = target ? cellKey(target) : null, copy = location.current.input.altKey;
      setDrag((d) => (d && (d.over !== over || d.copy !== copy) ? { ...d, over, copy } : d));
    },
    onDrop: ({ source, location }) => {
      setDrag(null);
      const { all, tz, moves } = latest.current;
      const post = all.find((p) => p.id === source.data.id), target = location.current.dropTargets[0]?.data.target as Target | undefined;
      if (!post || !target) return; // let go outside, or Esc
      const now = Date.now(), { altKey, clientX, clientY } = location.current.input;
      const plan = planDrop(post, target, { projectTz: tz, now }, altKey);
      if (plan.kind === "ask") {
        const wanted = plan.part ? partClock(plan.day, plan.part, post.tz, tz) : usualTime(all, post.platform, now);
        const time = upcomingTime(plan.day, wanted, post.tz, tz, now);
        setAsk({ id: post.id, day: plan.day, time, copy: plan.copy, at: { x: clientX, y: clientY } });
      } else void moves.apply(post, plan);
    },
  }), []);
  const closeAsk = useCallback(() => setAsk(null), []);
  const asking = ask && all.find((p) => p.id === ask.id);

  /* ---- peek: Space, or resting the pointer a second */
  const [peek, setPeek] = useState<{ id: number; rect: DOMRect } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined), hovered = useRef<Element | null>(null);
  const show = (card: Element) => setPeek({ id: Number(card.getAttribute("data-post")), rect: card.getBoundingClientRect() });
  const hover = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || e.buttons) return;
    const card = (e.target as Element).closest?.("[data-post]") ?? null;
    const next = (e.target as Element).closest?.(".chip-more") ? null : card;
    if (next === hovered.current) return;
    hovered.current = next;
    clearTimeout(timer.current);
    setPeek(null);
    if (next) timer.current = setTimeout(() => show(next), 1000);
  };
  const unhover = () => { hovered.current = null; clearTimeout(timer.current); setPeek(null); };
  useEffect(() => {
    const gone = () => unhover();
    window.addEventListener("scroll", gone, true);
    return () => { window.removeEventListener("scroll", gone, true); clearTimeout(timer.current); };
  }, []);

  /* ---- keys on a card */
  const columns = (): Columns => {
    if (view === "list") { const g = listGroups(shown, tz); return [[[...g.upcoming, ...g.waiting, ...g.posted].map((p) => p.id)]]; }
    if (phone) return [[[...(map.get(anchor) ?? []), ...tray].map((p) => p.id)]];
    // a column is a day; in the week it is split by part of the day, so left and right stay in the same row
    if (view === "month") return [...[...map.keys()].sort().map((d) => [map.get(d)!.map((p) => p.id)]), [tray.map((p) => p.id)]];
    return [...days.map((d) => PARTS.map((part) => (map.get(d) ?? []).filter((p) => partIdOf(p, tz) === part.id).map((p) => p.id))), [tray.map((p) => p.id)]];
  };
  const onKey = (e: KeyboardEvent) => {
    const open = (e.target as Element).closest?.(".chip-open"), card = open?.closest("[data-post]");
    if (e.key === "Escape") return setPeek(null);
    if (!card) return;
    const post = all.find((p) => p.id === Number(card.getAttribute("data-post")));
    if (!post) return;
    if (e.key === " ") { e.preventDefault(); if (peek?.id === post.id) setPeek(null); else show(card); return; }
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); card.querySelector<HTMLElement>(".chip-more > button")?.click(); return; }
    if (!e.key.startsWith("Arrow") || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    setPeek(null);
    if (!e.altKey) {
      // with the days down the side, up and down change the day
      const turned = view === "week" && down ? ({ ArrowUp: "ArrowLeft", ArrowDown: "ArrowRight", ArrowLeft: "ArrowUp", ArrowRight: "ArrowDown" } as const)[e.key as Arrow] : (e.key as Arrow);
      const id = nextFocus(columns(), post.id, turned);
      if (id !== null) document.querySelector<HTMLElement>(`.cal [data-post="${id}"] .chip-open`)?.focus();
      return;
    }
    const ctx = { projectTz: tz, now: Date.now() };
    const plan = e.key === "ArrowLeft" ? shiftDays(post, -1, ctx) : e.key === "ArrowRight" ? shiftDays(post, 1, ctx) : nudge(post, e.key === "ArrowUp" ? -30 : 30, ctx);
    if ("ms" in plan) {
      const day = localDate(plan.ms, tz);
      if ((view === "week" && (phone ? day !== anchor : !days.includes(day))) || (view === "month" && day.slice(0, 7) !== anchor.slice(0, 7))) change({ week: day });
    }
    void moves.apply(post, plan);
    focusPost(post.id);
  };

  /* ---- single keys */
  const keyRef = useRef({ step, goToday, change });
  keyRef.current = { step, goToday, change };
  useEffect(() => {
    let sinceG = 0; // "g l" goes to the Library, it must not also pick the list
    const on = (fn: () => void) => (e: globalThis.KeyboardEvent) => { if (!isTyping(e) && !e.repeat && Date.now() - sinceG > 1000) { e.preventDefault(); fn(); } };
    const to = (v: View) => on(() => keyRef.current.change({ view: v === "week" ? null : v }));
    return tinykeys(window, {
      g: (e) => { if (!isTyping(e)) sinceG = Date.now(); },
      w: to("week"), m: to("month"), l: to("list"),
      "[": on(() => keyRef.current.step(-1)), "]": on(() => keyRef.current.step(1)),
      ".": on(() => keyRef.current.goToday()),
      "$mod+z": on(() => void undoLast()),
    });
  }, []);

  const ready = !!(posts.data && project.data);

  const add = (day: string, part: DayPart, platform: Platform) => {
    // your own usual time if it falls in this part, else the part's
    const t = Date.now(), usual = usualTime(all, platform, t), time = upcomingTime(day, partOf(hourOf(usual)).id === part.id ? usual : part.at, tz, tz, t), placed = placeOnDay(day, time, tz, tz);
    // late tonight there may be no half hour left: start it without a time
    const when = placed && placed.ms > t ? { local_date: placed.local_date, local_time: time, tz } : {};
    actions.create(platform, when).then((p) => go(`/${slug}/write/${p.id}`), toast.fail);
  };
  const openPost = (p: Post) => go(`/${slug}/write/${p.id}`);
  const openDay = (day: string) => change({ view: null, week: day });

  const head = (title: string, lead: string) => <PageHead title={title} lead={lead} />;
  const error = posts.error ?? project.error;
  if (error && !ready) return <div className="cal">{head("Calendar", "Your posts by day and time.")}<Failed what="The calendar" error={error} retry={() => { void posts.refetch(); void project.refetch(); }} /></div>;
  if (!ready) return <div className="cal">{head("Calendar", "Your posts by day and time.")}<Loading rows={4} /></div>;

  const [from, to] = [days[0]!, days[6]!];
  const range = view === "month" ? fmtMonth(anchor)
    : `${from.slice(0, 7) === to.slice(0, 7) ? Number(from.slice(8)) : fmtDayMonth(from)} to ${fmtDayMonth(to)}`;
  const emptyWeek = view === "week" && !days.some((d) => map.has(d));
  const count = view === "list" ? shown.length : view === "month" ? [...map].reduce((n, [d, l]) => n + (d.startsWith(anchor.slice(0, 7)) ? l.length : 0), 0) : days.reduce((n, d) => n + (map.get(d)?.length ?? 0), 0);
  const how = phone ? (view === "month" ? "Tap a day to see its posts." : "Use a post's menu to move it.") : view === "list" ? "Use a post's menu to move it." : "Drag one to move it.";
  const lead = emptyWeek ? "Every post, by day and time." : count ? `${count} ${count === 1 ? "post" : "posts"}${view === "list" ? "" : ` this ${view}`}. ${how}` : `No posts ${view === "list" ? "yet" : `this ${view}`}.`;
  const nextDay = [...map.keys()].sort().find((d) => d > to && d >= today);
  const unit = view === "month" ? "month" : "week";
  const groups = listGroups(shown, tz);
  const slot = { posts: shown, hints, tz, now, today, only, add };
  const trayBox = (
    <aside className={`cal-trayside ${tray.length ? "" : "cal-trayempty"}`} aria-labelledby="cal-tray-h">
      <h2 id="cal-tray-h">Unscheduled ({tray.length})</h2>
      <DropCell target={{ kind: "tray" }} className="cal-tray">
        {tray.length ? <ul>{tray.map((p) => <Card key={p.id} post={p} hints={hints.get(p.id)} />)}</ul> : <p className="small muted">Posts without a day wait here.</p>}
      </DropCell>
    </aside>
  );

  return (
    <Drag.Provider value={{ post: all.find((p) => p.id === drag?.id) ?? null, over: drag?.over ?? null, copy: drag?.copy ?? false, ctx: { projectTz: tz, now } }}>
      <div className="cal" onKeyDown={onKey} onKeyUp={(e) => { if (e.key === " " && (e.target as Element).closest(".chip-open")) e.preventDefault(); }} onPointerOver={hover} onPointerLeave={unhover} onPointerDown={unhover}>
        {head("Calendar", lead)}
        <div className="cal-head">
          {view !== "list" && <div className="cal-nav">
            <IconButton label={`Previous ${unit}`} onClick={() => step(-1)}><Icon name="back" /></IconButton>
            <IconButton label={`Next ${unit}`} onClick={() => step(1)}><Icon name="next" /></IconButton>
            <h2 aria-live="polite">{range}</h2>
            <Button look="quiet" onClick={goToday}>Today</Button>
          </div>}
          <Segmented<View> label="View" value={view} onChange={(v) => change({ view: v === "week" ? null : v })} options={[{ value: "week", label: phone ? "Day" : "Week" }, { value: "month", label: "Month" }, { value: "list", label: "List" }]} />
          <Segmented<Filter> label="Platform" value={filter} onChange={(v) => change({ platform: v === "all" ? null : v })} options={[{ value: "all", label: "All" }, { value: "linkedin", label: phone ? <PlatformMark platform="linkedin" /> : "LinkedIn" }, { value: "x", label: phone ? <PlatformMark platform="x" /> : "X" }]} />
        </div>

        {emptyWeek && (
          <Empty title="Nothing planned this week" action={nextDay ? <Button look="quiet" onClick={() => openDay(nextDay)}>Go to the next planned post</Button> : to < today ? <Button look="quiet" onClick={goToday}>Go to this week</Button> : undefined}>
            {to < today ? "This week is over." : phone ? "Use Add in a part of the day to start a post." : tray.length ? "Drag a post from Unscheduled to a day, or use + to start one." : "Use + in a day to start a post."}
          </Empty>
        )}

        {view === "week" && !phone && <>{tray.length > 0 && trayBox}<Week slug={slug} days={days} sequences={sequences.data ?? []} down={down} {...slot} />{!tray.length && trayBox}</>}
        {view === "week" && phone && <><Day days={days} day={anchor} pick={(d) => change({ week: d })} {...slot} />{trayBox}</>}
        {view === "month" && <>{!phone && tray.length > 0 && trayBox}<Month anchor={anchor} posts={shown} tz={tz} today={today} phone={phone} openDay={openDay} openPost={openPost} />{!phone && !tray.length && trayBox}</>}
        {view === "list" && (shown.length === 0 ? <div><Empty title="No posts yet">Start one with New post.</Empty></div> : <div className="cal-list">
          {([["Upcoming", groups.upcoming], ["Unscheduled", groups.waiting], ["Posted", groups.posted]] as const).map(([name, list]) => list.length > 0 && (
            <section key={name}><h2>{name}</h2>
              {byDay(list, tz).map(([day, own]) => (
                <div className="cal-group" key={day ?? "none"}>
                  <h3><Leaf date={day} time={own.length === 1 && postMs(own[0]!) !== null ? localTime(postMs(own[0]!)!, tz) : null} icon={name === "Posted" ? "check" : "edit"} /><span className={day ? "sr" : ""}>{day ? fmtDayLong(day).replace(/,? \d{4}$/, "") : name === "Posted" ? "Date unknown" : "No day yet"}</span></h3>
                  <ul>{own.map((p) => <Card key={p.id} post={p} hints={hints.get(p.id)} roomy />)}</ul>
                </div>
              ))}
            </section>
          ))}
        </div>)}

        {asking && <MovePopover post={asking} day={ask.day} time={ask.time} at={ask.at} copy={ask.copy} ctx={{ projectTz: tz, now }} onClose={closeAsk}
          onDone={(plan) => { setAsk(null); void moves.apply(asking, plan).then((ok) => { if (ok) focusPost(asking.id); }); }} />}
        {peek && !drag && (() => { const p = all.find((x) => x.id === peek.id); return p ? <Peek post={p} rect={peek.rect} project={project.data} now={now} /> : null; })()}
      </div>
    </Drag.Provider>
  );
}

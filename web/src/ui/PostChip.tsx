/** One post as a card, and the menu that does everything dragging does. Shared by Calendar, Today and Campaigns. */
import { type KeyboardEvent, type ReactNode, type Ref, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { fileUrl } from "@/lib/api";
import { postMs, useProject, useSlug, usePosts } from "@/lib/data";
import { useNow } from "@/lib/now";
import { SITE, STATE_WORD } from "@/lib/states";
import { fmtDay, localDate, localTime, zoneCity } from "@/lib/time";
import type { Post } from "@/lib/types";
import { MovePopover } from "@/screens/calendar/MovePopover";
import { dayOf, isMovable, nextDayPlan, nudge, type Plan, upcomingTime, usualTime } from "@/screens/calendar/dropRules";
import { focusPost, useMove } from "@/screens/calendar/useMove";
import { Icon, Leaf, PlatformMark, StateBadge } from "./index";
import "./PostChip.css";

/** "09:30", in the project's zone: the same clock that places the post in the calendar. */
export function chipTime(post: Post, projectTz: string, showDay = false): string {
  const ms = postMs(post);
  if (ms === null) return post.status === "published" ? post.published_at_raw || "Date unknown" : "No time";
  return `${showDay ? `${fmtDay(localDate(ms, projectTz))} ` : ""}${localTime(ms, projectTz)}`;
}

/** When a post was planned in another zone: "21:30 in Kolkata". */
export function ownTime(post: Post, projectTz: string): string | undefined {
  const ms = postMs(post);
  return ms === null || post.tz === projectTz ? undefined : `${localTime(ms, post.tz)} in ${zoneCity(post.tz)}`;
}

export function chipPicture(post: Post) {
  const m = post.parts[0]?.media[0];
  const a = m?.asset?.kind === "image" ? m.asset : m?.poster;
  return a ? { asset: a, alt: m!.alt_text, video: m!.asset?.kind === "video" } : null;
}

/** A small picture of what is in the post. A video shows its cover with a play mark; it plays in Drafts and Write. */
function ChipPicture({ picture, className }: { picture: NonNullable<ReturnType<typeof chipPicture>>; className: string }) {
  const img = <img className={picture.video ? undefined : className} src={fileUrl(useSlug(), picture.asset)} alt="" loading="lazy" draggable={false} />;
  return picture.video ? <span className={`${className} chip-video`}>{img}<i><Icon name="play" size={14} /></i></span> : img;
}

export function PostChip({ post, onOpen, showDay, menu, dragHandleRef, roomy }: {
  post: Post;
  /** Default: open it in Write. */
  onOpen?: (post: Post) => void;
  showDay?: boolean;
  /** What sits in the corner. Default: <PostMenu />. Pass false or null for none. */
  menu?: ReactNode;
  /** Gets the whole card, to make it draggable. */
  dragHandleRef?: Ref<HTMLElement>;
  /** A wider card for lists, with its picture at the side. */
  roomy?: boolean;
}) {
  const slug = useSlug(), go = useNavigate(), tz = useProject().data?.tz ?? post.tz;
  const open = () => (onOpen ? onOpen(post) : void go(`/${slug}/write/${post.id}`));
  const picture = chipPicture(post), when = chipTime(post, tz, showDay);
  // a list across days has the day at its side, so the words only need the time
  const ms = postMs(post), leaf = roomy && showDay !== undefined;
  return (
    <article ref={dragHandleRef} className={`chip-card chip-${post.state} ${roomy ? "chip-roomy" : ""} ${leaf ? "chip-dated" : ""}`} data-post={post.id}>
      {leaf && <Leaf date={ms === null ? null : localDate(ms, tz)} time={ms === null ? null : localTime(ms, tz)} icon={post.state === "idea" ? "ideas" : "edit"} />}
      {roomy && picture && <ChipPicture picture={picture} className="chip-side" />}
      <button type="button" className="chip-open" onClick={open} aria-label={`${SITE[post.platform]}, ${when}, ${post.title}, ${STATE_WORD[post.state]}${post.needs.length ? `. ${post.needs.join(". ")}` : ""}`}>
        <span className="chip-head"><PlatformMark platform={post.platform} size={18} /><time title={ownTime(post, tz)}>{leaf ? chipTime(post, tz) : when}</time></span>
        <span className="chip-words">{post.title}</span>
        {picture && !roomy && <ChipPicture picture={picture} className="chip-pic" />}
        <span className="chip-state"><StateBadge state={post.state} /></span>
        {post.needs.length > 0 && <span className="chip-why">{post.needs.join(". ")}</span>}
      </button>
      {menu === undefined ? <PostMenu post={post} /> : menu}
    </article>
  );
}

export function PostMenu({ post }: { post: Post }) {
  const slug = useSlug(), go = useNavigate(), tz = useProject().data?.tz ?? post.tz, now = useNow(), moves = useMove(), posts = usePosts().data ?? [];
  const [open, setOpen] = useState(false), [asking, setAsking] = useState(false), [at, setAt] = useState({ x: 0, y: 0 });
  const button = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null);
  const ctx = { projectTz: tz, now }, movable = isMovable(post);
  const close = useCallback(() => { setOpen(false); setAsking(false); button.current?.focus(); }, []);

  useLayoutEffect(() => {
    const el = list.current, b = button.current?.getBoundingClientRect();
    if (!open || !el || !b) return;
    const h = el.offsetHeight, w = el.offsetWidth;
    el.style.left = `${Math.max(8, Math.min(b.right - w, window.innerWidth - w - 8))}px`;
    el.style.top = `${b.bottom + h + 8 > window.innerHeight ? Math.max(8, b.top - h - 6) : b.bottom + 6}px`;
    el.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!list.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false); };
    const gone = () => setOpen(false);
    document.addEventListener("pointerdown", away);
    window.addEventListener("resize", gone);
    return () => { document.removeEventListener("pointerdown", away); window.removeEventListener("resize", gone); };
  }, [open]);

  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); close(); }
    if (e.key === "Tab") setOpen(false);
    const items = [...(list.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step) { e.preventDefault(); items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus(); }
  };
  const item = (label: string, run: () => unknown, icon?: ReactNode, look = "") => (
    <button type="button" role="menuitem" className={look} onClick={() => { close(); void run(); }}>{icon}{label}</button>
  );
  const move = (plan: Plan) => { void moves.apply(post, plan).then((ok) => { if (ok) focusPost(post.id); }); };

  const day = dayOf(post, tz), today = localDate(now, tz);
  const startDay = day && day > today ? day : today;
  const startTime = post.local_time ?? upcomingTime(startDay, usualTime(posts, post.platform, now), post.tz, tz, now);

  return (
    // events from the portals must not reach the card or the day behind it
    <span className="chip-more" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <button ref={button} type="button" className="btn icon plain" aria-haspopup="menu" aria-expanded={open} aria-label={`Actions for ${post.title}`} title="Actions" onClick={() => setOpen((o) => !o)}><Icon name="more" /></button>
      {open && createPortal(
        <div ref={list} className="chip-menu" role="menu" aria-label={`Actions for ${post.title}`} onKeyDown={keys}>
          {item("Open", () => go(`/${slug}/write/${post.id}`), <Icon name="edit" size={18} />)}
          {movable && item("Move to…", () => { const b = button.current!.getBoundingClientRect(); setAt({ x: b.left - 220, y: b.bottom + 6 }); setAsking(true); }, <Icon name="calendar" size={18} />)}
          {movable && post.local_time && item("Earlier 30 min", () => move(nudge(post, -30, { projectTz: tz, now: Date.now() })))}
          {movable && post.local_time && item("Later 30 min", () => move(nudge(post, 30, { projectTz: tz, now: Date.now() })))}
          {movable && post.local_time && item("Same time tomorrow", () => move(nextDayPlan(post, { projectTz: tz, now: Date.now() })))}
          {item("Duplicate", () => moves.duplicate(post), <Icon name="copy" size={18} />)}
          {movable && post.local_date && item("Unschedule", () => move({ kind: "tray", copy: false }), <Icon name="undo" size={18} />)}
          <hr />
          {movable && post.state !== "skipped" && item("Set aside", () => moves.setAside(post))}
          {item("Delete", () => moves.remove(post), <Icon name="trash" size={18} />, "danger")}
        </div>, document.body)}
      {asking && <MovePopover post={post} day={startDay} time={startTime} at={at} ctx={ctx} onClose={close} onDone={(plan) => { close(); move(plan); }} />}
    </span>
  );
}

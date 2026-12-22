/** The stretched time bar: arches in the sky that the sun rides, the hour ribbon under the hills, and the controls. */
import { type KeyboardEvent, type PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { usePosts, useProject, useSlug } from "@/lib/data";
import { useMedia } from "@/lib/media";
import { useNow } from "@/lib/now";
import { isTyping } from "@/lib/shortcuts";
import { height } from "@/lib/sky";
import { fmtDay, fmtDayMonth, fmtMonth, fmtWeekday, localDate, localTime, wallToMs } from "@/lib/time";
import { useSky, useSliding } from "@/shell/Sky";
import { Button, copyText, Icon, PlatformMark, useToast } from "@/ui";
import { arches, detail, hourFinder, ribbonPaint } from "./art";
import { timed } from "./feed";
import { getLiveAt, setLiveAt, throttle, useDrafts, useLiveAt } from "./live";
import { Drafts, Options } from "./Options";
import { DAY, dayTicks, fullRange, keyTarget, neighbour, snap, stopsOf, toMinute, valueText, viewOf, type Range } from "./window";
import "./then.css";

export interface ScrubberProps { atMs: number; onChange: (ms: number) => void; onClose: () => void }

const ZOOMS = [21, 42, 366], NARROW_ZOOMS = [7, 42, 366]; // days on screen; past the first, old posts are reachable too
const STEP_MS = 1600;
const INSET = 40; // where the ribbon starts and ends, in from the sky's edges; the arches use the same
const PHONE_DAYS = 2.2; // days across the sky on a phone, where the sun stays in the middle

export function Scrubber({ atMs, onChange, onClose }: ScrubberProps) {
  const posts = usePosts(), project = useProject(), now = useNow(), drafts = useDrafts(), live = useLiveAt();
  const tz = project.data?.tz ?? "UTC", at = live ?? atMs;
  const phone = useMedia("(max-width: 699px)"), zooms = useMedia("(max-width: 1099px)") ? NARROW_ZOOMS : ZOOMS, still = useMedia("(prefers-reduced-motion: reduce)");

  const items = timed(posts.data ?? [], { includeDrafts: drafts });
  const stops = stopsOf(items.map((i) => i.at));

  // the stretch shown: held still while a finger is on it
  const [zoom, setZoom] = useState(0), prevStart = useRef(now - 3 * DAY), held = useRef<Range | null>(null);
  const view = held.current ?? viewOf(fullRange(items.map((i) => i.at), now, at, zoom > 0), zooms[zoom]! * DAY, at, prevStart.current);
  prevStart.current = view.start;
  const len = view.end - view.start, pct = (ms: number) => `${((ms - view.start) / len) * 100}%`;
  const inView = (ms: number) => ms >= view.start && ms <= view.end;

  // the address follows the moment, a few times a second at most
  const write = useRef(onChange), sent = useRef(new Set<number>()), seen = useRef(atMs);
  write.current = onChange;
  const [address] = useState(() => throttle((ms: number) => { if (getLiveAt() === null) return; sent.current.add(ms); write.current(ms); }, 350));
  const move = (ms: number) => { const m = toMinute(ms); setLiveAt(m); address.run(m); };
  useEffect(() => {
    if (seen.current === atMs) return;
    seen.current = atMs;
    const want = getLiveAt(), ours = sent.current.has(atMs);
    sent.current.delete(atMs);
    if (want === null || held.current) return;
    if (want === atMs) setLiveAt(null);
    else if (!ours) { address.cancel(); setLiveAt(null); } // moved from elsewhere: "." or Back
  }, [atMs, address]);
  useEffect(() => () => { address.cancel(); setLiveAt(null); }, [address]);

  const go = (ms: number) => { setPlaying(false); move(ms); };
  const prev = neighbour(stops, at, -1), next = neighbour(stops, at, 1);

  /* dragging */
  const track = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  useSliding(dragging);
  const toPointer = (e: PointerEvent) => {
    const box = track.current!.getBoundingClientRect(), width = box.width || 1, v = held.current!;
    const ms = v.start + (Math.min(Math.max(e.clientX - box.left, 0), width) / width) * (v.end - v.start);
    move(snap(ms, stops, (v.end - v.start) / width));
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button > 0) return;
    e.preventDefault();
    held.current = view;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    track.current!.focus({ preventScroll: true });
    setDragging(true);
    toPointer(e);
  };
  const up = () => { held.current = null; setDragging(false); };
  // the same drag for the ribbon and for the sun in the sky: x means the same in both
  const drag = { onPointerDown: down, onPointerMove: (e: PointerEvent) => { if (held.current) toPointer(e); }, onPointerUp: up, onPointerCancel: up, onLostPointerCapture: up };
  const key = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const to = keyTarget(e.key, e.shiftKey, at, stops, view);
    if (to !== null || /^(Arrow|Page|Home|End)/.test(e.key)) e.preventDefault();
    if (to !== null) go(to);
  };

  /* play: post to post */
  const [playing, setPlaying] = useState(false), playButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!playing || still) return;
    if (next === null) { setPlaying(false); return; }
    const t = setTimeout(() => move(next), STEP_MS);
    return () => clearTimeout(t);
  }, [playing, still, next]); // move only touches stable things
  useEffect(() => {
    if (!playing) return;
    const stop = (e: Event) => { if (!playButton.current?.contains(e.target as Node)) setPlaying(false); };
    const kinds = ["pointerdown", "keydown", "wheel", "touchstart"];
    kinds.forEach((k) => window.addEventListener(k, stop, true));
    return () => kinds.forEach((k) => window.removeEventListener(k, stop, true));
  }, [playing]);

  /* [ ] previous and next post, Esc leaves */
  const keys = useRef<(e: globalThis.KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e) || document.querySelector("[role=menu]")) return;
    if (e.key === "Escape") { e.preventDefault(); onClose(); }
    const to = e.key === "[" ? prev : e.key === "]" ? next : null;
    if (to !== null) { e.preventDefault(); go(to); }
  };
  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  /* the typed field keeps what you are typing */
  const wall = `${localDate(at, tz)}T${localTime(at, tz)}`;
  const [typed, setTyped] = useState<string | null>(null);

  const slug = useSlug(), toast = useToast(), navigate = useNavigate();
  const backToNow = () => { setTyped(null); setPlaying(false); address.cancel(); setLiveAt(null); navigate(`/${slug}/then`, { replace: true }); };
  const copy = async () => {
    const link = `${location.origin}/${slug}/then?at=${new Date(at).toISOString().slice(0, 16)}Z`;
    if (await copyText(link)) toast.say("Link copied"); else toast.fail(new Error(`Copy this link: ${link}`));
  };

  /* what the ribbon shows: midnights are worked out once per stretch, not on every frame of a drag */
  const sky = useSky(), skyW = sky?.box.w || 1000, skyH = sky?.box.h ?? 0;
  const ribbon = Math.max(1, phone ? skyW - 176 : skyW - 2 * INSET);
  const days = useMemo(() => dayTicks({ start: view.start - DAY, end: view.end }, tz), [view.start, view.end, tz]);
  const ticks = days.filter((d) => d.ms >= view.start);
  const months = len / DAY > ribbon / 6, marks = months ? ticks.filter((d) => d.date.endsWith("-01")) : ticks;
  const paint = useMemo(() => ribbonPaint(view, ribbon, marks.map((d) => d.ms), hourFinder(days.map((d) => d.ms))), [view.start, view.end, ribbon, days]); // eslint-disable-line react-hooks/exhaustive-deps

  /* day names under the ribbon; the chosen one is a chip that moves with the thumb */
  const room = INSET + ((at - view.start) / len) * ribbon, chip = Math.min(Math.max(room, 68), skyW - 68);
  const every = Math.max(1, Math.ceil(72 / ((ribbon * DAY) / len)));
  const names = (months ? marks : ticks.filter((_, i) => i % every === 0)).map((d) => {
    const ms = months ? d.ms : d.ms + DAY / 2;
    return { key: d.date, ms, x: INSET + ((ms - view.start) / len) * ribbon, text: months ? fmtMonth(d.date).slice(0, 3) : `${fmtWeekday(d.date)} ${Number(d.date.slice(8))}` };
  }).filter((n) => inView(n.ms) && Math.abs(n.x - chip) > 96);

  /* the sky: the arches, the posts standing on them, and the sun at the chosen moment */
  const near = Math.round(at / DAY);
  const nearDays = useMemo(() => (phone ? dayTicks({ start: (near - 4) * DAY, end: (near + 4) * DAY }, tz) : []), [phone, near, tz]);
  const hourAt = useMemo(() => hourFinder((phone ? nearDays : days).map((d) => d.ms)), [phone, nearDays, days]);
  const k = phone ? skyW / (PHONE_DAYS * DAY) : ribbon / len;
  const x = (ms: number) => (phone ? skyW / 2 + (ms - at) * k : INSET + (ms - view.start) * k);
  const hill = phone ? 60 : 96, amp = Math.min(phone ? 66 : skyW < 1100 ? 86 : 100, Math.max(40, k * DAY * 0.75)), d = phone ? 72 : skyW < 1100 ? 88 : 96, base = skyH - hill * 0.62 - 8;
  const draw = detail(k * DAY, phone ? PHONE_DAYS : len / DAY), y = (ms: number) => base - amp * (draw === "none" ? 0.5 : height(hourAt(ms)));
  const sunX = x(at), sunY = y(at), place = sky?.place;
  useLayoutEffect(() => { if (skyH) place?.({ x: sunX, y: sunY, d }); }, [place, skyH, sunX, sunY, d]);
  useLayoutEffect(() => () => place?.(null), [place]);
  const seenSpan = phone ? { start: at - (PHONE_DAYS / 2) * DAY, end: at + (PHONE_DAYS / 2) * DAY } : { start: view.start - INSET / k, end: view.end + INSET / k };
  const paths = draw === "none" || !skyH ? null : arches(seenSpan, x, base, amp, hourAt);

  // posts that would cover each other on the arches stack upwards
  const stands: { item: (typeof items)[number]; x: number; y: number }[] = [];
  if (paths) for (const i of items) {
    if (i.at < seenSpan.start || i.at > seenSpan.end) continue;
    const spot = { item: i, x: x(i.at), y: y(i.at) }, last = stands.at(-1);
    if (last && spot.x - last.x < 28 && Math.abs(spot.y - last.y) < 28) spot.y = last.y - 28;
    stands.push(spot);
  }

  const prevButton = { disabled: prev === null, onClick: () => prev !== null && go(prev), "aria-label": "Previous post", title: "Previous post ([)" };
  const nextButton = { disabled: next === null, onClick: () => next !== null && go(next), "aria-label": "Next post", title: "Next post (])" };

  return (
    <div className="then-scrub">
      {sky?.air && skyH > 0 && createPortal(
        <div className="then-art" aria-hidden="true">
          <svg width={skyW} height={skyH}>
            {paths && <path className="then-arch" d={paths.day} />}
            {paths && draw === "full" && <path className="then-arch night" d={paths.night} />}
            {stands.map(({ item: i, ...spot }) => (
              <g key={i.post.id} className={`then-stand ${i.mark ? "draft" : ""}`} transform={`translate(${spot.x} ${spot.y})`}>
                <rect x="-14" y="-14" width="28" height="28" rx="9" />
                <g transform="translate(-11 -11)"><PlatformMark platform={i.post.platform} size={22} /></g>
              </g>
            ))}
          </svg>
          {!phone && <div className="then-grab" style={{ left: sunX - d / 2, top: sunY - d / 2, width: d, height: d }} {...drag} />}
        </div>, sky.air)}

      <div className="then-bar">
        {phone && <button type="button" className="then-thumbkey" {...prevButton}><Icon name="back" size={24} /><span>Earlier</span></button>}
        <div className="then-rail" style={phone ? undefined : { paddingInline: INSET }}>
          <div ref={track} className="then-track" role="slider" tabIndex={0} aria-label="Time shown"
            aria-valuemin={Math.floor(view.start / 60_000)} aria-valuemax={Math.ceil(view.end / 60_000)} aria-valuenow={Math.round(at / 60_000)} aria-valuetext={valueText(at, tz)}
            onKeyDown={key} {...drag}>
            <span className="then-paint" style={{ background: paint }} aria-hidden="true" />
            {items.filter((i) => inView(i.at)).map((i) => (
              <span key={i.post.id} aria-hidden="true" className={`then-stop ${i.post.platform} ${i.mark ? "draft" : ""}`} style={{ left: pct(i.at) }} />
            ))}
            {inView(now) && <span className="then-now" style={{ left: pct(now) }} aria-hidden="true" />}
            <span className="then-thumb" style={{ left: pct(at) }} aria-hidden="true" />
          </div>
        </div>
        {phone && <button type="button" className="then-thumbkey fwd" {...nextButton}><Icon name="next" size={24} /><span>Next</span></button>}
      </div>
      {!phone && (
        <div className="then-days" aria-hidden="true">
          {names.map((n) => <span key={n.key} style={{ left: n.x }}>{n.text}</span>)}
          <b style={{ left: chip }}>{fmtWeekday(localDate(at, tz))} {Number(localDate(at, tz).slice(8))}, {localTime(at, tz)}</b>
        </div>
      )}

      <div className="then-controls">
        {!phone && <Button look="dark" {...prevButton}><Icon name="back" size={20} />Previous post</Button>}
        {!phone && <Button {...nextButton}>Next post<Icon name="next" size={20} /></Button>}
        {!still && (
          <button ref={playButton} type="button" className="btn dark icon" disabled={!playing && next === null} onClick={() => { if (!playing && next !== null) move(next); setPlaying(!playing); }} aria-label={playing ? "Pause" : "Play through posts"} title={playing ? "Pause" : "Play through posts"}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18"><path d={playing ? "M4 3h3v12H4zM11 3h3v12h-3z" : "M5 3l10 6-10 6z"} fill="currentColor" /></svg>
          </button>
        )}
        <label className="then-when"><span className="sr">Date and time</span>
          <input type="datetime-local" value={typed ?? wall} onBlur={() => setTyped(null)} onChange={(e) => {
            const v = e.target.value;
            setTyped(v);
            const ms = /^20\d\d-/.test(v) ? wallToMs(v.slice(0, 10), v.slice(11, 16), tz) : null;
            if (ms !== null) go(ms);
          }} />
        </label>
        {Math.abs(at - now) >= 60_000 && <Button look="quiet" className="then-back" onClick={backToNow}>Back to now</Button>}
        {!phone && <span className="then-forward"><Drafts /></span>}
        <Options at={at} tz={tz} phone={phone}>
          <div className="then-row">
            <Button look="quiet" onClick={() => setZoom((zoom + 1) % zooms.length)} title={`Showing ${fmtDayMonth(localDate(view.start, tz))} to ${fmtDayMonth(localDate(view.end, tz))}`}>{zoom < zooms.length - 1 ? "Show more days" : "Show fewer days"}</Button>
            <Button look="quiet" onClick={copy} aria-label="Copy link to this moment"><Icon name="link" size={20} />Copy link</Button>
          </div>
        </Options>
      </div>
      <p className="sr" role="status">{playing ? `Playing. ${fmtDay(localDate(at, tz))} ${localTime(at, tz)}` : ""}</p>
    </div>
  );
}

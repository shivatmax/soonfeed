/** The sky at the top of every screen: rings, sun or moon, two hills. It also hands the hour's colours to the rest of the page. */
import { createContext, type CSSProperties, type ReactNode, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { height, hourOf, isNight, skyAt } from "@/lib/sky";
import { useTheme } from "@/lib/theme";
import { localTime } from "@/lib/time";
import "./sky.css";

export type SkySize = "tall" | "short" | "thin";
export interface SkyView {
  /** Hour of the day, 0 to 24. */
  hour: number;
  /** The time in the sun. Leave out when the sky is not a real moment. */
  clock?: string;
  size: SkySize;
  /** Pressing the sun. */
  onSun?: () => void;
  sunLabel?: string;
}
/** Where the sun sits, in pixels from the top left of the sky. */
export interface SunSpot { x: number; y: number; d: number }

interface SkyContext { words: HTMLElement | null; below: HTMLElement | null; air: HTMLElement | null; box: { w: number; h: number }; ask: (id: string, v: Partial<SkyView> | null) => void; place: (s: SunSpot | null) => void }
const Context = createContext<SkyContext | null>(null);
/** The sky's parts, for a screen that draws in it (Then). Null outside the shell, as in tests. */
export const useSky = () => useContext(Context);

/**
 * A screen's headline and main action. They show in the sky; without a sky (tests) they show in place.
 * `at` turns the sky to a moment and prints its time in the sun.
 */
export function SkyHead({ title, lead, children, at, size, className = "" }: { title: ReactNode; lead?: ReactNode; children?: ReactNode; at?: { ms: number; tz: string; onSun?: () => void; sunLabel?: string } | null; size?: SkySize; className?: string }) {
  const sky = useContext(Context), ask = sky?.ask, id = useId();
  const clock = at ? localTime(at.ms, at.tz) : undefined, press = useRef(at?.onSun), canPress = !!at?.onSun, sunLabel = at?.sunLabel;
  press.current = at?.onSun;
  useLayoutEffect(() => {
    ask?.(id, { ...(clock && { clock, hour: hourOf(clock), sunLabel, onSun: canPress ? () => press.current?.() : undefined }), ...(size && { size }) });
    return () => ask?.(id, null);
  }, [ask, id, clock, size, canPress, sunLabel]);
  const words = <div className={`sky-words ${typeof title === "string" && title.length > 42 ? "sky-long" : ""} ${className}`}><h1>{title}</h1>{lead && <div className="sky-lead">{lead}</div>}{children && <div className="sky-acts">{children}</div>}</div>;
  return sky ? sky.words && createPortal(words, sky.words) : words;
}
/** Something under the hills and above the page, like the hour ribbon in Then. */
export function SkyBelow({ children }: { children: ReactNode }) {
  const sky = useContext(Context);
  return sky ? sky.below && createPortal(children, sky.below) : children;
}

const STARS = (() => { let r = 7; const n = () => (r = (r * 16807) % 2147483647) / 2147483647; return Array.from({ length: 60 }, () => ({ x: n() * 100, y: n() * 78, r: n() > 0.85 ? 2.4 : 1.3 })); })();
const HILL = { tall: 96, short: 72, thin: 52 }, HILL_PHONE = { tall: 60, short: 48, thin: 36 };

/** Draws the sky and gives screens a place in it. `view` is the sky this address has when the screen asks for nothing else. */
export function Sky({ view: base, top, children }: { view: SkyView; top: ReactNode; children: ReactNode }) {
  const dark = useTheme() === "dark";
  const [asked, setAsked] = useState<{ id: string; v: Partial<SkyView> } | null>(null), [spot, place] = useState<SunSpot | null>(null);
  const [words, setWords] = useState<HTMLElement | null>(null), [below, setBelow] = useState<HTMLElement | null>(null), [air, setAir] = useState<HTMLElement | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const ask = useCallback((id: string, v: Partial<SkyView> | null) => setAsked((old) => (v ? { id, v } : old?.id === id ? null : old)), []);
  const view = { ...base, ...asked?.v };
  // five minutes is finer than anyone can see, and spares a repaint every tick
  const hour = Math.round(view.hour * 12) / 12, colours = useMemo(() => skyAt(hour, dark), [hour, dark]), night = isNight(hour);

  useLayoutEffect(() => {
    const s = document.documentElement.style, set = { ground: colours.ground, surface: colours.surface, sunken: colours.sunken, back: colours.back, front: colours.front, "on-sky": colours.on, "on-sky-inv": colours.onInverse };
    for (const [k, v] of Object.entries(set)) s.setProperty(`--${k}`, v);
  }, [colours]);
  useLayoutEffect(() => {
    if (!air) return;
    const measure = () => setBox((old) => (old.w === air.clientWidth && old.h === air.clientHeight ? old : { w: air.clientWidth, h: air.clientHeight }));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(air);
    return () => watch.disconnect();
  }, [air]);

  const phone = box.w > 0 && box.w < 700, tablet = !phone && box.w < 1100, size = view.size, hill = (phone ? HILL_PHONE : HILL)[size];
  const d = size === "tall" ? (phone ? 92 : tablet ? 136 : 176) : size === "short" ? (phone ? 68 : tablet ? 100 : 116) : phone ? 56 : 84;
  const sun = spot ?? { d, x: box.w * (phone ? 0.82 : 0.84), y: box.h - hill * 0.62 - d * 0.2 - (phone ? 22 : Math.min(box.h * 0.42, 190)) * height(hour) };
  const vars = { "--sx": `${sun.x}px`, "--sy": `${sun.y}px`, "--sd": `${sun.d}px`, "--hill": `${hill}px`, ...Object.fromEntries(colours.rings.map((c, i) => [`--ring${i + 1}`, c])) } as CSSProperties;
  const context = useMemo(() => ({ words, below, air, box, ask, place }), [words, below, air, box, ask]);

  return (
    <Context.Provider value={context}>
      {top}
      <div className={`sky sky-${size} ${night ? "sky-night" : ""}`} style={vars}>
        <div className="sky-air">
          <div className="sky-art" ref={setAir}>
            <div className="sky-rings" aria-hidden="true" />
            {night && <svg className="sky-stars" aria-hidden="true">{STARS.map((s, i) => <circle key={i} cx={`${s.x}%`} cy={`${s.y}%`} r={s.r} />)}</svg>}
            {view.onSun ? <button type="button" className="sky-sun" onClick={view.onSun} aria-label={view.sunLabel ?? `${view.clock}. See your feed later`}>{view.clock}</button>
              : <span className="sky-sun" aria-hidden="true">{view.clock}</span>}
            <svg className="sky-hills" viewBox="0 0 1440 120" preserveAspectRatio="none" aria-hidden="true">
              <path fill="var(--back)" d="M0 62C150 22 280 18 430 48S720 92 890 56 1190 0 1440 40V120H0Z" />
              <path fill="var(--front)" d="M0 96C190 60 340 58 520 84S840 116 1010 82 1290 44 1440 66V120H0Z" />
              <path className="sky-shore" fill="var(--ground)" d="M0 112C240 100 420 102 640 113S1120 118 1440 100V121H0Z" />
            </svg>
          </div>
          <div className="sky-slot" ref={setWords} />
        </div>
        <div className="sky-below" ref={setBelow} />
      </div>
      {children}
    </Context.Provider>
  );
}

/** One ring bursts from the sun, once: a post was approved. */
export function sunBurst() {
  const air = document.querySelector(".sky-art");
  if (!air || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const ring = document.createElement("span");
  ring.className = "sky-burst";
  ring.addEventListener("animationend", () => ring.remove());
  air.append(ring);
}

/** While something slides through time, colours should keep up. */
export function useSliding(on: boolean) {
  useEffect(() => { document.documentElement.toggleAttribute("data-sliding", on); return () => document.documentElement.removeAttribute("data-sliding"); }, [on]);
}

/** The sky behind every screen. It follows the clock, or the moment shown in Feed. Decoration: nothing depends on seeing it. */
import { type CSSProperties, useEffect, useSyncExternalStore } from "react";
import { hourOf } from "@/lib/dayparts";
import { moonAt, type Orb, skyAt, sunAt } from "@/lib/sky";
import { useNow } from "@/lib/now";
import { useTheme } from "@/lib/theme";
import { localTime } from "@/lib/time";
import "./backdrop.css";

let shown: number | null = null, zone: string | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());
const show = (hour: number | null) => { if (hour !== shown) { shown = hour; tell(); } };
const live = (tz: string | null) => { if (tz !== zone) { zone = tz; tell(); } };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** The clock the sky follows: the open project's. Without a project it is the computer's. */
export function useSkyZone(tz: string | undefined) {
  useEffect(() => { if (tz) live(tz); }, [tz]);
  useEffect(() => () => live(null), []);
}

/** Lets a screen choose the hour of the sky while it is open; null leaves it to the clock. */
export function useSkyHour(hour: number | null) {
  useEffect(() => show(hour), [hour]);
  useEffect(() => () => show(null), []);
}

/** The sun and moon keep to the right half, clear of the titles. */
const place = ({ along, up, seen }: Orb): CSSProperties => ({ transform: `translate3d(${(54 + along * 40).toFixed(2)}vw, ${(150 - up * 96).toFixed(1)}px, 0)`, opacity: seen });

/** The hour in a zone. The sky must never take the app down, so a zone the browser does not know gives the computer's hour. */
const hourIn = (ms: number, tz: string | null) => {
  if (tz) try { return hourOf(localTime(ms, tz)); } catch { /* fall through */ }
  const d = new Date(ms); return d.getHours() + d.getMinutes() / 60;
};

export function Backdrop() {
  const dark = useTheme() === "dark", now = useNow(), chosen = useSyncExternalStore(subscribe, () => shown), tz = useSyncExternalStore(subscribe, () => zone);
  const hour = chosen ?? hourIn(now, tz);
  const [top, middle, low, far, near] = skyAt(hour, dark), moon = moonAt(hour);
  return (
    <div className={`sky ${chosen === null ? "" : "sliding"}`} aria-hidden="true" style={{ "--sky-top": top, "--sky-mid": middle, "--sky-low": low, "--hill-far": far, "--hill-near": near } as CSSProperties}>
      <div className="sky-stars" style={{ opacity: moon.seen }} />
      <div className="sky-orb sky-sun" style={place(sunAt(hour))}><i /></div>
      <div className="sky-orb sky-moon" style={place(moon)}><i /></div>
      <svg className="sky-hills" viewBox="0 0 1200 200" preserveAspectRatio="none">
        <path className="far" d="M0 92C190 30 380 36 600 84s420 40 600-20v136H0z" />
        <path className="near" d="M0 146c240-44 430-30 660 2s380 14 540-32v84H0z" />
      </svg>
    </div>
  );
}

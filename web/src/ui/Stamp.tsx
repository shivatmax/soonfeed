import { useId } from "react";
import { height, hourOf, INK, isNight, MOON, skyAt, SUN } from "@/lib/sky";
import { useTheme } from "@/lib/theme";

/** A small picture of the sky at the minute a post goes out. Decoration: the time is always written beside it. `clock` is "18:30", or null for no time yet. */
export function Stamp({ clock, wide, className = "" }: { clock: string | null; wide?: boolean; className?: string }) {
  const dark = useTheme() === "dark", id = useId(), w = wide ? 180 : 60, h = 60;
  if (!clock) return <svg className={`stamp ${className}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width={w} height={h} fill="var(--tint)" /><g fill="none" stroke="var(--edge)" strokeWidth="2.5"><path d={`M0 48h${w}`} strokeDasharray="5 6" /><circle cx={w / 2} cy="28" r="10" strokeDasharray="5 5" /></g></svg>;
  const hour = hourOf(clock), s = skyAt(hour, dark), along = ((hour + 18) % 12) / 12, x = w * (wide ? 0.2 + 0.6 * along : 0.36 + 0.28 * along), y = 44 - 27 * height(hour), k = wide ? 1.5 : 1;
  return (
    <svg className={`stamp ${className}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <clipPath id={id}><rect width={w} height={h} /></clipPath>
      <g clipPath={`url(#${id})`}>
        <rect width={w} height={h} fill={s.rings[4]} />
        <circle cx={x} cy={y} r={46 * k} fill={s.rings[3]} /><circle cx={x} cy={y} r={32 * k} fill={s.rings[2]} /><circle cx={x} cy={y} r={20 * k} fill={s.rings[1]} />
        <circle cx={x} cy={y} r="9" fill={isNight(hour) ? MOON : SUN} />
        <path d={`M0 50Q${w * 0.3} 38 ${w * 0.6} 47T${w} 44V60H0Z`} fill={s.front ?? INK} />
      </g>
    </svg>
  );
}
